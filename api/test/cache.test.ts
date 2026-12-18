import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/lib/config.js';
import { loadSeatMap } from '../src/modules/seats/repo.js';
import { api, buy, checkout, db, insertEvent, lockSeats, makeUser, seatIds, truncateAll } from './helpers.js';

type U = Awaited<ReturnType<typeof makeUser>>;
let alice: U;
let bob: U;
let eventId: string;
let seats: string[];

const mapFor = async (token?: string) => (await api('GET', `/api/v1/events/${eventId}/seats`, { token })).body;
const statuses = (snap: any) => Object.fromEntries(snap.seats.map((s: any) => [s.id, s.status]));

/** The seat map straight from the DB (no cache), as Bob would see it. */
async function dbView(userId: string) {
  const { rows } = await db.raw(
    `SELECT id, CASE WHEN status = 'LOCKED' AND locked_until > now() AND locked_by = ? THEN 'LOCKED_BY_ME'
                     WHEN status = 'LOCKED' AND locked_until > now() THEN 'LOCKED'
                     WHEN status = 'SOLD' OR available_from > now() THEN 'SOLD'
                     ELSE 'AVAILABLE' END AS status
     FROM seats WHERE event_id = ?`,
    [userId, eventId],
  );
  return Object.fromEntries(rows.map((r: any) => [r.id, r.status]));
}

beforeEach(async () => {
  await truncateAll();
  const org = await makeUser('org@test.com', 'ORGANIZER');
  alice = await makeUser('alice@test.com');
  bob = await makeUser('bob@test.com');
  eventId = (await insertEvent(org.id)).id;
  seats = await seatIds(eventId);
});

afterAll(() => db.destroy());

describe('seat-map cache (integration)', () => {
  const original = config.lockMinutes;
  afterEach(() => {
    config.lockMinutes = original;
  });

  it('after each committed write, the next map read matches the DB', async () => {
    await mapFor(bob.token); // warm the cache
    await lockSeats(alice.token, eventId, [seats[0], seats[1]]);
    expect(statuses(await mapFor(bob.token))).toEqual(await dbView(bob.id));

    await api('DELETE', `/api/v1/events/${eventId}/seats/${seats[1]}/lock`, { token: alice.token });
    expect(statuses(await mapFor(bob.token))).toEqual(await dbView(bob.id));

    const booking = await checkout(alice.token, eventId, { seatIds: [seats[0]] });
    expect(statuses(await mapFor(bob.token))).toEqual(await dbView(bob.id));

    await api('POST', `/api/v1/bookings/${booking.body.id}/cancel`, { token: alice.token });
    const after = statuses(await mapFor(bob.token));
    expect(after).toEqual(await dbView(bob.id));
    expect(after[seats[0]]).toBe('SOLD'); // refund hold
  });

  it('after a rolled-back write (payment failed), the map is unchanged', async () => {
    await lockSeats(alice.token, eventId, [seats[0]]);
    const before = await mapFor(alice.token);
    const fail = await checkout(alice.token, eventId, { seatIds: [seats[0]], simulate: 'fail' });
    expect(fail.status).toBe(402);
    expect(statuses(fail.body.details.snapshot)).toEqual(statuses(before));
    expect(statuses(await mapFor(alice.token))).toEqual(await dbView(alice.id));
  });

  it('organizer event cancel is visible immediately', async () => {
    await buy(alice.token, eventId, [seats[0]]);
    expect((await mapFor()).bookable).toBe(true);
    const org = await db('users').where({ email: 'org@test.com' }).first();
    const { signToken } = await import('../src/lib/jwt.js');
    await api('POST', `/api/v1/organizer/events/${eventId}/cancel`, { token: await signToken(org.id, 'ORGANIZER') });
    expect((await mapFor()).bookable).toBe(false);
  });

  it('TTL is capped by the next lock expiry, so an expiring lock never shows stale', async () => {
    config.lockMinutes = 0.05; // 3 s
    await lockSeats(alice.token, eventId, [seats[0]]);
    const data = await loadSeatMap(eventId);
    expect(data!.ttlMs).toBeGreaterThan(0);
    expect(data!.ttlMs).toBeLessThanOrEqual(3000);

    expect(statuses(await mapFor(bob.token))[seats[0]]).toBe('LOCKED'); // cached now
    await new Promise((r) => setTimeout(r, 3300));
    expect(statuses(await mapFor(bob.token))[seats[0]]).toBe('AVAILABLE'); // no write happened; TTL did it
  });

  it('TTL is at most 30 s when nothing is about to change', async () => {
    const data = await loadSeatMap(eventId);
    expect(data!.ttlMs).toBe(30000);
  });

  it('sends Cache-Control: no-store on seat-map responses', async () => {
    const { app } = await import('../src/app.js');
    const res = await app.request(`/api/v1/events/${eventId}/seats`);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
