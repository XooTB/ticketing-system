import bcrypt from 'bcryptjs';
import { db } from '../src/db/knex.js';
import { insertSeatGrid } from '../src/db/seats-sql.js';

export { db };

export async function truncateAll(): Promise<void> {
  await db.raw('TRUNCATE tickets, seats, bookings, promo_codes, events, users CASCADE');
}

// Hashing once keeps the tests fast (cost 10 takes ~50 ms per hash).
const PASSWORD = 'password123';
let hashCache: string | undefined;
async function passwordHash(): Promise<string> {
  hashCache ??= await bcrypt.hash(PASSWORD, 10);
  return hashCache;
}

export async function insertUser(
  email: string,
  role: 'CUSTOMER' | 'ORGANIZER' = 'CUSTOMER',
): Promise<{ id: string; email: string; role: string }> {
  const [user] = await db('users')
    .insert({ name: email.split('@')[0], email, password_hash: await passwordHash(), role })
    .returning(['id', 'email', 'role']);
  return user;
}

/** Inserts an event starting `startsIn` from the DB clock, with a seat grid. */
export async function insertEvent(
  organizerId: string,
  opts: { startsIn?: string; rows?: number; seatsPerRow?: number; vipRows?: number } = {},
): Promise<{ id: string }> {
  const { startsIn = '30 days', rows = 2, seatsPerRow = 5, vipRows = 1 } = opts;
  const {
    rows: [event],
  } = await db.raw(
    `INSERT INTO events (organizer_id, title, venue, starts_at, vip_price, regular_price)
     VALUES (?, 'Test Event', 'Test Hall', now() + ?::interval, 200000, 80000) RETURNING id`,
    [organizerId, startsIn],
  );
  await insertSeatGrid(db, event.id, rows, seatsPerRow, vipRows);
  return event;
}

export async function seatIds(eventId: string): Promise<string[]> {
  const rows = await db('seats').where({ event_id: eventId }).orderBy(['row_label', 'seat_number']).select('id');
  return rows.map((r) => r.id);
}

import { app } from '../src/app.js';
import { signToken, type Role } from '../src/lib/jwt.js';

export type ApiResult = { status: number; body: any };

/** Calls the app in-process. */
export async function api(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await app.request(path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** A user row plus a valid token for it. */
export async function makeUser(email: string, role: Role = 'CUSTOMER') {
  const user = await insertUser(email, role);
  return { ...user, token: await signToken(user.id, role) };
}

export async function lockSeats(token: string, eventId: string, ids: string[]) {
  for (const id of ids) {
    const res = await api('POST', `/api/v1/events/${eventId}/seats/${id}/lock`, { token });
    if (res.status !== 200) throw new Error(`lock failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

export async function checkout(
  token: string,
  eventId: string,
  body: { seatIds: string[]; checkoutId?: string; promoCode?: string; simulate?: 'success' | 'fail' },
) {
  return api('POST', `/api/v1/events/${eventId}/checkout`, {
    token,
    body: { checkoutId: body.checkoutId ?? crypto.randomUUID(), simulate: 'success', ...body },
  });
}

export async function insertPromo(
  eventId: string,
  code: string,
  opts: { type?: 'PERCENT' | 'FIXED'; value?: number; maxUses?: number; validToSql?: string; active?: boolean } = {},
) {
  const { type = 'PERCENT', value = 10, maxUses = 100, validToSql = null, active = true } = opts;
  await db.raw(
    `INSERT INTO promo_codes (event_id, code, type, value, max_uses, active, valid_to)
     VALUES (?, ?, ?, ?, ?, ?, ${validToSql ?? 'NULL'})`,
    [eventId, code, type, value, maxUses, active],
  );
}

/** Many customers at once (one bulk insert), each with a token. */
export async function makeUsers(n: number, prefix = 'user') {
  const hash = await passwordHash();
  const rows = await db('users')
    .insert(
      Array.from({ length: n }, (_, i) => ({
        name: `${prefix}${i}`,
        email: `${prefix}${i}@test.com`,
        password_hash: hash,
        role: 'CUSTOMER',
      })),
    )
    .returning(['id', 'email']);
  return Promise.all(rows.map(async (u: any) => ({ ...u, token: await signToken(u.id, 'CUSTOMER') })));
}

export function countStatuses(results: { status: number }[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const r of results) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

/** The no-overbooking invariants, checked directly in the DB. */
export async function overbookingInvariants(eventId: string) {
  const { rows } = await db.raw(
    `SELECT
       (SELECT count(*) FROM seats WHERE event_id = :e AND status = 'SOLD')::int AS sold_seats,
       (SELECT count(*) FROM seats WHERE event_id = :e)::int AS total_seats,
       (SELECT count(*) FROM tickets t JOIN seats s ON s.id = t.seat_id
          WHERE s.event_id = :e AND t.status = 'ACTIVE')::int AS active_tickets,
       (SELECT count(*) FROM (SELECT t.seat_id FROM tickets t JOIN seats s ON s.id = t.seat_id
          WHERE s.event_id = :e AND t.status = 'ACTIVE' GROUP BY t.seat_id HAVING count(*) > 1) x)::int AS seats_with_two_active,
       (SELECT count(*) FROM seats s WHERE s.event_id = :e AND s.status = 'SOLD'
          AND (SELECT count(*) FROM tickets t WHERE t.seat_id = s.id AND t.status = 'ACTIVE'
               AND t.booking_id = s.booking_id) <> 1)::int AS sold_without_one_ticket`,
    { e: eventId },
  );
  return rows[0] as {
    sold_seats: number;
    total_seats: number;
    active_tickets: number;
    seats_with_two_active: number;
    sold_without_one_ticket: number;
  };
}

/** Lock + checkout in one go; returns the booking body. */
export async function buy(token: string, eventId: string, ids: string[], promoCode?: string) {
  await lockSeats(token, eventId, ids);
  const res = await checkout(token, eventId, { seatIds: ids, promoCode });
  if (res.status !== 201) throw new Error(`checkout failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

import { seatMapCache } from '../src/modules/seats/service.js';

/**
 * Direct SQL that changes rows behind the app's back (e.g. to make time pass).
 * The app would have invalidated the seat-map cache after a real write, so do it here too.
 */
export async function sqlWrite(query: string, bindings: any = []) {
  const result = await db.raw(query, bindings);
  seatMapCache.clear();
  return result;
}
