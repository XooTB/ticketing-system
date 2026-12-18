import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, insertEvent, makeUser, seatIds, truncateAll, sqlWrite } from './helpers.js';

type U = Awaited<ReturnType<typeof makeUser>>;
let alice: U;
let bob: U;
let org: U;
let eventId: string;
let seats: string[];

const lockPath = (seatId: string, ev = eventId) => `/api/v1/events/${ev}/seats/${seatId}/lock`;
const statusOf = (snapshot: any, seatId: string) => snapshot.seats.find((s: any) => s.id === seatId).status;

beforeEach(async () => {
  await truncateAll();
  org = await makeUser('org@test.com', 'ORGANIZER');
  alice = await makeUser('alice@test.com');
  bob = await makeUser('bob@test.com');
  eventId = (await insertEvent(org.id)).id;
  seats = await seatIds(eventId);
});

afterAll(() => db.destroy());

describe('events', () => {
  it('lists and gets events publicly', async () => {
    const list = await api('GET', '/api/v1/events');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: eventId, bookable: true, cancelled: false, vipPrice: 200000 });
    const one = await api('GET', `/api/v1/events/${eventId}`);
    expect(one.body.title).toBe('Test Event');
    expect((await api('GET', '/api/v1/events/00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await api('GET', '/api/v1/events/not-a-uuid')).status).toBe(400);
  });
});

describe('seat map', () => {
  it('returns the snapshot publicly, in row/number order', async () => {
    const res = await api('GET', `/api/v1/events/${eventId}/seats`);
    expect(res.status).toBe(200);
    expect(res.body.bookable).toBe(true);
    expect(res.body.seats).toHaveLength(10);
    expect(res.body.seats[0]).toMatchObject({ row: 'A', number: 1, tier: 'VIP', status: 'AVAILABLE' });
    expect(res.body.seats[5]).toMatchObject({ row: 'B', number: 1, tier: 'REGULAR' });
    expect(Number.isNaN(Date.parse(res.body.serverNow))).toBe(false);
  });

  it('shows LOCKED_BY_ME only with a valid token; a bad token is 401', async () => {
    await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(statusOf((await api('GET', `/api/v1/events/${eventId}/seats`, { token: alice.token })).body, seats[0])).toBe('LOCKED_BY_ME');
    expect(statusOf((await api('GET', `/api/v1/events/${eventId}/seats`)).body, seats[0])).toBe('LOCKED');
    expect(statusOf((await api('GET', `/api/v1/events/${eventId}/seats`, { token: bob.token })).body, seats[0])).toBe('LOCKED');
    expect((await api('GET', `/api/v1/events/${eventId}/seats`, { token: 'bad' })).status).toBe(401);
  });
});

describe('locks', () => {
  it('locks and unlocks a seat', async () => {
    const lock = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(lock.status).toBe(200);
    expect(lock.body).toMatchObject({ result: 'LOCKED', seatId: seats[0] });
    expect(statusOf(lock.body.snapshot, seats[0])).toBe('LOCKED_BY_ME');

    const row = await db.raw(
      `SELECT status, locked_by, locked_until - now() BETWEEN interval '9 minutes 50 seconds' AND interval '10 minutes' AS ten
       FROM seats WHERE id = ?`,
      [seats[0]],
    );
    expect(row.rows[0]).toMatchObject({ status: 'LOCKED', locked_by: alice.id, ten: true });

    const unlock = await api('DELETE', lockPath(seats[0]), { token: alice.token });
    expect(unlock.status).toBe(200);
    expect(unlock.body.result).toBe('UNLOCKED');
    expect(statusOf(unlock.body.snapshot, seats[0])).toBe('AVAILABLE');
    expect((await db('seats').where({ id: seats[0] }).first()).status).toBe('AVAILABLE');
  });

  it('re-locking by the same user returns the same lockedUntil (no extension)', async () => {
    const first = await api('POST', lockPath(seats[0]), { token: alice.token });
    await new Promise((r) => setTimeout(r, 50));
    const second = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(second.status).toBe(200);
    expect(second.body.lockedUntil).toBe(first.body.lockedUntil);
  });

  it("refuses another user's live lock with 409 and a snapshot that hides the holder", async () => {
    await api('POST', lockPath(seats[0]), { token: alice.token });
    const res = await api('POST', lockPath(seats[0]), { token: bob.token });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SEAT_UNAVAILABLE');
    expect(statusOf(res.body.details.snapshot, seats[0])).toBe('LOCKED');
    expect(JSON.stringify(res.body)).not.toContain(alice.id);
    // Bob cannot unlock Alice's seat either.
    const unlock = await api('DELETE', lockPath(seats[0]), { token: bob.token });
    expect(unlock.status).toBe(404);
    expect(unlock.body.code).toBe('LOCK_NOT_FOUND');
    expect(statusOf(unlock.body.details.snapshot, seats[0])).toBe('LOCKED');
  });

  it('lets someone else take an expired lock', async () => {
    await api('POST', lockPath(seats[0]), { token: alice.token });
    await sqlWrite(`UPDATE seats SET locked_until = now() - interval '1 second' WHERE id = ?`, [seats[0]]);

    // The expired lock reads as AVAILABLE everywhere.
    const map = await api('GET', `/api/v1/events/${eventId}/seats`, { token: alice.token });
    expect(statusOf(map.body, seats[0])).toBe('AVAILABLE');
    // Alice can no longer unlock it.
    expect((await api('DELETE', lockPath(seats[0]), { token: alice.token })).status).toBe(404);

    const res = await api('POST', lockPath(seats[0]), { token: bob.token });
    expect(res.status).toBe(200);
    expect((await db('seats').where({ id: seats[0] }).first()).locked_by).toBe(bob.id);
  });

  it('gives a fresh expiry when re-locking your own expired lock', async () => {
    const first = await api('POST', lockPath(seats[0]), { token: alice.token });
    await sqlWrite(`UPDATE seats SET locked_until = now() - interval '1 second' WHERE id = ?`, [seats[0]]);
    const again = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(again.status).toBe(200);
    expect(Date.parse(again.body.lockedUntil)).toBeGreaterThan(Date.parse(first.body.lockedUntil) - 2000);
  });

  it('returns 422 EVENT_CLOSED for a cancelled or started event', async () => {
    await sqlWrite(`UPDATE events SET status = 'CANCELLED', cancelled_at = now() WHERE id = ?`, [eventId]);
    const cancelled = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(cancelled.status).toBe(422);
    expect(cancelled.body.code).toBe('EVENT_CLOSED');

    await sqlWrite(`UPDATE events SET status = 'PUBLISHED', cancelled_at = NULL, starts_at = now() - interval '1 minute' WHERE id = ?`, [eventId]);
    const started = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(started.status).toBe(422);
    expect(started.body.code).toBe('EVENT_CLOSED');
    expect((await api('GET', `/api/v1/events/${eventId}/seats`)).body.bookable).toBe(false);
  });

  it('cannot lock a seat on the refund hold until available_from passes', async () => {
    await sqlWrite(`UPDATE seats SET available_from = now() + interval '12 hours' WHERE id = ?`, [seats[0]]);
    const held = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(held.status).toBe(409);
    expect(statusOf(held.body.details.snapshot, seats[0])).toBe('SOLD');

    await sqlWrite(`UPDATE seats SET available_from = now() - interval '1 second' WHERE id = ?`, [seats[0]]);
    const ok = await api('POST', lockPath(seats[0]), { token: alice.token });
    expect(ok.status).toBe(200);
    expect((await db('seats').where({ id: seats[0] }).first()).available_from).toBeNull();
  });

  it('returns 404 for a seat of another event and for an unknown event', async () => {
    const other = await insertEvent(org.id);
    const otherSeat = (await seatIds(other.id))[0];
    const res = await api('POST', lockPath(otherSeat), { token: alice.token });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('SEAT_NOT_FOUND');
    const noEvent = await api('POST', lockPath(seats[0], '00000000-0000-0000-0000-000000000000'), { token: alice.token });
    expect(noEvent.status).toBe(404);
    expect(noEvent.body.code).toBe('EVENT_NOT_FOUND');
  });

  it('needs a token (401) and the CUSTOMER role (403)', async () => {
    expect((await api('POST', lockPath(seats[0]))).status).toBe(401);
    const res = await api('POST', lockPath(seats[0]), { token: org.token });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('every snapshot matches the database', async () => {
    await api('POST', lockPath(seats[1]), { token: bob.token });
    const res = await api('POST', lockPath(seats[0]), { token: alice.token });
    const { rows } = await db.raw(
      `SELECT id, CASE WHEN status = 'LOCKED' AND locked_until > now() AND locked_by = ? THEN 'LOCKED_BY_ME'
                       WHEN status = 'LOCKED' AND locked_until > now() THEN 'LOCKED'
                       WHEN status = 'SOLD' OR available_from > now() THEN 'SOLD'
                       ELSE 'AVAILABLE' END AS status
       FROM seats WHERE event_id = ?`,
      [alice.id, eventId],
    );
    const expected = Object.fromEntries(rows.map((r: any) => [r.id, r.status]));
    const actual = Object.fromEntries(res.body.snapshot.seats.map((s: any) => [s.id, s.status]));
    expect(actual).toEqual(expected);
  });
});
