import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/lib/config.js';
import {
  api,
  countStatuses,
  db,
  insertEvent,
  insertPromo,
  makeUser,
  makeUsers,
  overbookingInvariants,
  seatIds,
  truncateAll,
} from './helpers.js';

// These run many requests at once through the in-process app. The knex pool
// (DB_POOL_MAX, default 20) means up to 20 queries really run in parallel.

let organizerId: string;
const lock = (token: string, eventId: string, seatId: string) =>
  api('POST', `/api/v1/events/${eventId}/seats/${seatId}/lock`, { token });
const pay = (token: string, eventId: string, body: object) =>
  api('POST', `/api/v1/events/${eventId}/checkout`, { token, body: { simulate: 'success', ...body } });

beforeEach(async () => {
  await truncateAll();
  organizerId = (await makeUser('org@test.com', 'ORGANIZER')).id;
});

afterAll(() => db.destroy());

describe('concurrency', () => {
  it('A: 60 users lock the same seat at once -> exactly one wins', async () => {
    const event = await insertEvent(organizerId);
    const [seat] = await seatIds(event.id);
    const users = await makeUsers(60);

    const results = await Promise.all(users.map((u) => lock(u.token, event.id, seat)));

    expect(countStatuses(results)).toEqual({ 200: 1, 409: 59 });
    const row = await db('seats').where({ id: seat }).first();
    const winner = users[results.findIndex((r) => r.status === 200)];
    expect(row).toMatchObject({ status: 'LOCKED', locked_by: winner.id });
  });

  it('B: 50 users grab 3 random seats each, then all check out -> no seat sold twice', async () => {
    const event = await insertEvent(organizerId, { rows: 10, seatsPerRow: 10, vipRows: 2 });
    const seats = await seatIds(event.id);
    const users = await makeUsers(50);

    const picks = users.map((u) => {
      const shuffled = [...seats].sort(() => Math.random() - 0.5);
      return { user: u, seats: shuffled.slice(0, 3) };
    });
    const lockResults = await Promise.all(
      picks.flatMap((p) => p.seats.map(async (s) => ({ user: p.user, seat: s, res: await lock(p.user.token, event.id, s) }))),
    );
    expect(lockResults.every((r) => r.res.status === 200 || r.res.status === 409)).toBe(true);

    const held = new Map<string, { token: string; seats: string[] }>();
    for (const r of lockResults.filter((x) => x.res.status === 200)) {
      const entry = held.get(r.user.id) ?? { token: r.user.token, seats: [] as string[] };
      entry.seats.push(r.seat);
      held.set(r.user.id, entry);
    }
    const checkouts = await Promise.all(
      [...held.values()].map((h) => pay(h.token, event.id, { checkoutId: randomUUID(), seatIds: h.seats })),
    );
    expect(checkouts.every((r) => r.status === 201)).toBe(true);

    const inv = await overbookingInvariants(event.id);
    expect(inv.sold_seats).toBeLessThanOrEqual(inv.total_seats);
    expect(inv.seats_with_two_active).toBe(0);
    expect(inv.sold_without_one_ticket).toBe(0);
    expect(inv.active_tickets).toBe(inv.sold_seats);
    const soldSeatIds = checkouts.flatMap((r) => r.body.tickets.map((t: any) => t.seatId));
    expect(new Set(soldSeatIds).size).toBe(soldSeatIds.length);
    expect(soldSeatIds.length).toBe(lockResults.filter((r) => r.res.status === 200).length);
  });

  it('C: 50 users check out at once with a 5-use promo -> exactly 5 discounts', async () => {
    const event = await insertEvent(organizerId, { rows: 5, seatsPerRow: 10, vipRows: 0 });
    const seats = await seatIds(event.id);
    await insertPromo(event.id, 'LIMITED5', { value: 20, maxUses: 5 });
    const users = await makeUsers(50);
    await Promise.all(users.map((u, i) => lock(u.token, event.id, seats[i])));

    const results = await Promise.all(
      users.map((u, i) => pay(u.token, event.id, { checkoutId: randomUUID(), seatIds: [seats[i]], promoCode: 'LIMITED5' })),
    );

    expect(countStatuses(results)).toEqual({ 201: 5, 409: 45 });
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'PROMO_EXHAUSTED')).toBe(true);
    expect(results.filter((r) => r.status === 201).every((r) => r.body.discount === 16000)).toBe(true);
    const promo = await db('promo_codes').where({ event_id: event.id, code: 'LIMITED5' }).first();
    expect(promo.used_count).toBe(5);
    expect(await db('bookings').where({ event_id: event.id }).count('* as n').first()).toEqual({ n: 5 });
  });

  it('D: the same checkout sent 20 times at once -> one booking', async () => {
    const event = await insertEvent(organizerId);
    const seats = await seatIds(event.id);
    const user = await makeUser('d@test.com');
    await lock(user.token, event.id, seats[0]);
    await lock(user.token, event.id, seats[1]);
    const body = { checkoutId: randomUUID(), seatIds: [seats[0], seats[1]] };

    const results = await Promise.all(Array.from({ length: 20 }, () => pay(user.token, event.id, body)));

    expect(countStatuses(results)).toEqual({ 201: 1, 200: 19 });
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(await db('bookings').where({ event_id: event.id }).count('* as n').first()).toEqual({ n: 1 });
  });
});

describe('lock expiry', () => {
  const original = config.lockMinutes;
  afterEach(() => {
    config.lockMinutes = original;
  });

  it('with LOCK_MINUTES=0.05 a lock expires after ~3 s and someone else can take it', async () => {
    config.lockMinutes = 0.05;
    const event = await insertEvent(organizerId);
    const [seat] = await seatIds(event.id);
    const [u1, u2] = await makeUsers(2);

    expect((await lock(u1.token, event.id, seat)).status).toBe(200);
    expect((await lock(u2.token, event.id, seat)).status).toBe(409);
    await new Promise((r) => setTimeout(r, 4000));
    const res = await lock(u2.token, event.id, seat);
    expect(res.status).toBe(200);
    expect((await db('seats').where({ id: seat }).first()).locked_by).toBe(u2.id);
  });
});
