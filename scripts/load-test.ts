// Load test against the running stack (docker compose up). Proves there is no
// overbooking under real HTTP concurrency. Run: npm run load-test (in /scripts).
//   API_URL       default http://localhost:3000/api/v1
//   DATABASE_URL  default postgres://ticketing:ticketing@localhost:5433/ticketing
// Prints markdown. Exits 1 if any invariant fails.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://ticketing:ticketing@localhost:5433/ticketing';
const RUN = randomUUID().slice(0, 8);
export const db = new pg.Client({ connectionString: DATABASE_URL });

type Res = { status: number; body: any };
type Check = { name: string; pass: boolean; detail: string };
export type Report = { name: string; requests: number; statuses: Record<number, number>; checks: Check[]; ms: number };

async function call(method: string, path: string, token?: string, body?: unknown): Promise<Res> {
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  } catch (err) {
    return { status: 0, body: { error: String(err) } }; // network error, counted as status 0
  }
}

function count(results: Res[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const r of results) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

const check = (name: string, pass: boolean, detail: string): Check => ({ name, pass, detail });

// ---------- setup helpers (not timed) ----------

export async function organizerToken(): Promise<string> {
  const res = await call('POST', '/auth/login', undefined, { email: 'organizer@demo.com', password: 'password123' });
  if (res.status !== 200) throw new Error(`organizer login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}

async function createEvent(orgToken: string, label: string, rows: number, seatsPerRow: number, vipRows: number) {
  // The start time comes from the DB clock, like everything else.
  const { rows: r } = await db.query(`SELECT to_json(now() + interval '30 days') #>> '{}' AS t`);
  const res = await call('POST', '/organizer/events', orgToken, {
    title: `[load-test] ${label} (${RUN})`,
    venue: 'Load Test Hall',
    startsAt: r[0].t,
    vipPrice: 200000,
    regularPrice: 80000,
    rows,
    seatsPerRow,
    vipRows,
  });
  if (res.status !== 201) throw new Error(`create event failed: ${res.status} ${JSON.stringify(res.body)}`);
  const seats = await call('GET', `/events/${res.body.id}/seats`);
  return { id: res.body.id as string, seatIds: seats.body.seats.map((s: any) => s.id) as string[] };
}

async function registerUsers(n: number, prefix: string) {
  const results = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      call('POST', '/auth/register', undefined, {
        name: `${prefix} ${i}`,
        email: `lt-${RUN}-${prefix}-${i}@load.test`,
        password: 'password123',
      }),
    ),
  );
  const bad = results.filter((r) => r.status !== 201);
  if (bad.length) throw new Error(`register failed for ${bad.length} users: ${JSON.stringify(bad[0])}`);
  return results.map((r) => ({ id: r.body.user.id as string, token: r.body.token as string }));
}

const lock = (token: string, eventId: string, seatId: string) =>
  call('POST', `/events/${eventId}/seats/${seatId}/lock`, token);
const pay = (token: string, eventId: string, body: object) =>
  call('POST', `/events/${eventId}/checkout`, token, { simulate: 'success', ...body });

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await fn();
  return [value, Math.round(performance.now() - start)];
}

// ---------- scenarios ----------

export async function scenarioA(orgToken: string): Promise<Report> {
  const event = await createEvent(orgToken, 'A one seat', 10, 10, 2);
  const users = await registerUsers(60, 'a');
  const seat = event.seatIds[0];

  const [results, ms] = await timed(() => Promise.all(users.map((u) => lock(u.token, event.id, seat))));

  const statuses = count(results);
  const winnerIdx = results.findIndex((r) => r.status === 200);
  const { rows } = await db.query(`SELECT status, locked_by FROM seats WHERE id = $1`, [seat]);
  return {
    name: 'A. 60 users lock the same seat at once',
    requests: results.length,
    statuses,
    ms,
    checks: [
      check('exactly 1 x 200', statuses[200] === 1, `200 x ${statuses[200] ?? 0}`),
      check('exactly 59 x 409', statuses[409] === 59, `409 x ${statuses[409] ?? 0}`),
      check(
        'DB: seat LOCKED by the one winner',
        rows[0].status === 'LOCKED' && winnerIdx >= 0 && rows[0].locked_by === users[winnerIdx].id,
        `status=${rows[0].status}`,
      ),
    ],
  };
}

async function scenarioB(orgToken: string): Promise<Report> {
  const event = await createEvent(orgToken, 'B whole hall', 10, 10, 2);
  const users = await registerUsers(200, 'b');
  const picks = users.map((u) => ({ user: u, seats: [...event.seatIds].sort(() => Math.random() - 0.5).slice(0, 3) }));

  const [lockResults, lockMs] = await timed(() =>
    Promise.all(
      picks.flatMap((p) => p.seats.map(async (s) => ({ user: p.user, seat: s, res: await lock(p.user.token, event.id, s) }))),
    ),
  );
  const held = new Map<string, { token: string; seats: string[] }>();
  for (const r of lockResults.filter((x) => x.res.status === 200)) {
    const h = held.get(r.user.id) ?? { token: r.user.token, seats: [] };
    h.seats.push(r.seat);
    held.set(r.user.id, h);
  }
  const [payResults, payMs] = await timed(() =>
    Promise.all([...held.values()].map((h) => pay(h.token, event.id, { checkoutId: randomUUID(), seatIds: h.seats }))),
  );

  const { rows } = await db.query(
    `SELECT
       (SELECT count(*) FROM seats WHERE event_id = $1 AND status = 'SOLD')::int AS sold,
       (SELECT count(*) FROM tickets t JOIN seats s ON s.id = t.seat_id WHERE s.event_id = $1 AND t.status = 'ACTIVE')::int AS active,
       (SELECT count(*) FROM (SELECT t.seat_id FROM tickets t JOIN seats s ON s.id = t.seat_id
          WHERE s.event_id = $1 AND t.status = 'ACTIVE' GROUP BY t.seat_id HAVING count(*) > 1) x)::int AS doubled,
       (SELECT count(*) FROM seats s WHERE s.event_id = $1 AND s.status = 'SOLD'
          AND (SELECT count(*) FROM tickets t WHERE t.seat_id = s.id AND t.status = 'ACTIVE') <> 1)::int AS sold_not_one`,
    [event.id],
  );
  const inv = rows[0];
  const ticketSeats = payResults.filter((r) => r.status === 201).flatMap((r) => r.body.tickets.map((t: any) => t.seatId));
  const lockStatuses = count(lockResults.map((r) => r.res));
  const payStatuses = count(payResults);
  const statuses: Record<number, number> = {};
  for (const [k, v] of [...Object.entries(lockStatuses), ...Object.entries(payStatuses)]) {
    statuses[Number(k)] = (statuses[Number(k)] ?? 0) + v;
  }
  return {
    name: `B. 200 users lock 3 random seats each (100-seat hall), then all holders check out`,
    requests: lockResults.length + payResults.length,
    statuses,
    ms: lockMs + payMs,
    checks: [
      check('no 5xx / network errors', !Object.keys(statuses).some((s) => Number(s) >= 500 || Number(s) === 0), JSON.stringify(statuses)),
      check('locks: only 200 or 409', Object.keys(lockStatuses).every((s) => s === '200' || s === '409'), `locks ${JSON.stringify(lockStatuses)} in ${lockMs} ms`),
      check('every holder checked out (201)', payStatuses[201] === held.size, `checkouts ${JSON.stringify(payStatuses)} in ${payMs} ms`),
      check('SOLD seats <= 100', inv.sold <= 100, `sold=${inv.sold}`),
      check('every SOLD seat has exactly one ACTIVE ticket', inv.sold_not_one === 0, `violations=${inv.sold_not_one}`),
      check('no seat has two ACTIVE tickets', inv.doubled === 0, `violations=${inv.doubled}`),
      check('ACTIVE tickets = SOLD seats', inv.active === inv.sold, `active=${inv.active}, sold=${inv.sold}`),
      check('tickets across bookings never repeat a seat', new Set(ticketSeats).size === ticketSeats.length, `${ticketSeats.length} tickets, ${new Set(ticketSeats).size} distinct seats`),
    ],
  };
}

async function scenarioC(orgToken: string): Promise<Report> {
  const event = await createEvent(orgToken, 'C promo', 5, 10, 0);
  const promo = await call('POST', `/organizer/events/${event.id}/promos`, orgToken, {
    code: 'LIMITED5',
    type: 'PERCENT',
    value: 20,
    maxUses: 5,
  });
  if (promo.status !== 201) throw new Error(`promo create failed: ${JSON.stringify(promo.body)}`);
  const users = await registerUsers(50, 'c');
  const locks = await Promise.all(users.map((u, i) => lock(u.token, event.id, event.seatIds[i])));
  if (locks.some((r) => r.status !== 200)) throw new Error('setup: a lock failed');

  const [results, ms] = await timed(() =>
    Promise.all(
      users.map((u, i) =>
        pay(u.token, event.id, { checkoutId: randomUUID(), seatIds: [event.seatIds[i]], promoCode: 'LIMITED5' }),
      ),
    ),
  );

  const statuses = count(results);
  const { rows } = await db.query(
    `SELECT (SELECT used_count FROM promo_codes WHERE event_id = $1 AND code = 'LIMITED5') AS used,
            (SELECT count(*)::int FROM bookings WHERE event_id = $1 AND discount > 0) AS discounted`,
    [event.id],
  );
  const exhausted = results.filter((r) => r.status === 409 && r.body.code === 'PROMO_EXHAUSTED').length;
  return {
    name: 'C. 50 users check out at once with a 5-use promo',
    requests: results.length,
    statuses,
    ms,
    checks: [
      check('exactly 5 x 201', statuses[201] === 5, `201 x ${statuses[201] ?? 0}`),
      check('exactly 45 x 409 PROMO_EXHAUSTED', exhausted === 45, `PROMO_EXHAUSTED x ${exhausted}`),
      check('DB: used_count = 5', rows[0].used === 5, `used_count=${rows[0].used}`),
      check('DB: exactly 5 discounted bookings', rows[0].discounted === 5, `discounted=${rows[0].discounted}`),
    ],
  };
}

async function scenarioD(orgToken: string): Promise<Report> {
  const event = await createEvent(orgToken, 'D idempotency', 2, 5, 1);
  const [user] = await registerUsers(1, 'd');
  for (const s of event.seatIds.slice(0, 2)) await lock(user.token, event.id, s);
  const body = { checkoutId: randomUUID(), seatIds: event.seatIds.slice(0, 2) };

  const [results, ms] = await timed(() => Promise.all(Array.from({ length: 20 }, () => pay(user.token, event.id, body))));

  const statuses = count(results);
  const ids = new Set(results.map((r) => r.body?.id));
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM bookings WHERE event_id = $1`, [event.id]);
  return {
    name: 'D. one user sends the same checkout 20 times at once',
    requests: results.length,
    statuses,
    ms,
    checks: [
      check('all 20 succeed (1 x 201 + 19 x 200)', statuses[201] === 1 && statuses[200] === 19, JSON.stringify(statuses)),
      check('all return the same booking id', ids.size === 1 && !ids.has(undefined), `${ids.size} distinct id(s)`),
      check('DB: exactly 1 booking row', rows[0].n === 1, `bookings=${rows[0].n}`),
    ],
  };
}

// ---------- main ----------

function print(r: Report) {
  console.log(`\n### ${r.name}\n`);
  console.log(`| Requests | Status codes | Time |`);
  console.log(`|---|---|---|`);
  const codes = Object.entries(r.statuses).map(([k, v]) => `${k} x ${v}`).join(', ');
  console.log(`| ${r.requests} | ${codes} | ${r.ms} ms |\n`);
  console.log(`| Invariant | Result | Detail |`);
  console.log(`|---|---|---|`);
  for (const c of r.checks) console.log(`| ${c.name} | ${c.pass ? 'PASS' : '**FAIL**'} | ${c.detail} |`);
}

async function main() {
  await db.connect();
  console.log(`## Load test run ${RUN}\n`);
  const { rows } = await db.query(`SELECT to_json(now()) #>> '{}' AS t`);
  console.log(`- API: ${API}\n- Started (DB clock): ${rows[0].t}\n- Node ${process.version}`);
  const org = await organizerToken();
  const reports: Report[] = [];
  for (const scenario of [scenarioA, scenarioB, scenarioC, scenarioD]) {
    const r = await scenario(org);
    print(r);
    reports.push(r);
  }
  const failed = reports.flatMap((r) => r.checks.filter((c) => !c.pass));
  console.log(`\n**Result: ${failed.length === 0 ? 'ALL INVARIANTS PASS' : `${failed.length} INVARIANT(S) FAILED`}**`);
  await db.end();
  process.exit(failed.length === 0 ? 0 : 1);
}

// Only run when executed directly, so demo-race.ts can import scenario A.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (err) => {
    console.error(err);
    await db.end().catch(() => {});
    process.exit(1);
  });
}
