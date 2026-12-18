import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, checkout, db, insertEvent, insertPromo, lockSeats, makeUser, seatIds, truncateAll, sqlWrite } from './helpers.js';

type U = Awaited<ReturnType<typeof makeUser>>;
let alice: U;
let bob: U;
let org: U;
let eventId: string;
let seats: string[]; // seats[0..4] VIP (2000 tk), seats[5..9] REGULAR (800 tk)

const statusOf = (snapshot: any, id: string) => snapshot.seats.find((s: any) => s.id === id).status;
const promoUsed = async (code: string) => (await db('promo_codes').where({ event_id: eventId, code }).first()).used_count;

beforeEach(async () => {
  await truncateAll();
  org = await makeUser('org@test.com', 'ORGANIZER');
  alice = await makeUser('alice@test.com');
  bob = await makeUser('bob@test.com');
  eventId = (await insertEvent(org.id)).id;
  seats = await seatIds(eventId);
});

afterAll(() => db.destroy());

describe('checkout', () => {
  it('books locked seats: booking, tickets and SOLD seats', async () => {
    await lockSeats(alice.token, eventId, [seats[0], seats[5]]);
    const res = await checkout(alice.token, eventId, { seatIds: [seats[0], seats[5]] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', subtotal: 280000, discount: 0, totalPaid: 280000, promoCode: null });
    expect(res.body.tickets).toHaveLength(2);
    expect(res.body.tickets[0]).toMatchObject({ row: 'A', number: 1, tier: 'VIP', price: 200000, status: 'ACTIVE' });
    expect(res.body.tickets[0].ticketCode).toMatch(/^[A-Z2-9]{8}$/);

    const dbSeats = await db('seats').whereIn('id', [seats[0], seats[5]]);
    for (const s of dbSeats) {
      expect(s).toMatchObject({ status: 'SOLD', booking_id: res.body.id, locked_by: null, locked_until: null });
    }
  });

  it("after A buys a seat, B's lock attempt gets a snapshot showing it SOLD", async () => {
    await lockSeats(alice.token, eventId, [seats[0]]);
    await checkout(alice.token, eventId, { seatIds: [seats[0]] });
    const res = await api('POST', `/api/v1/events/${eventId}/seats/${seats[0]}/lock`, { token: bob.token });
    expect(res.status).toBe(409);
    expect(statusOf(res.body.details.snapshot, seats[0])).toBe('SOLD');
  });

  it('rejects seats that are not locked, expired, or locked by someone else (410)', async () => {
    await lockSeats(alice.token, eventId, [seats[0], seats[1]]);
    await lockSeats(bob.token, eventId, [seats[2]]);
    await sqlWrite(`UPDATE seats SET locked_until = now() - interval '1 second' WHERE id = ?`, [seats[1]]);

    const res = await checkout(alice.token, eventId, { seatIds: [seats[0], seats[1], seats[2], seats[3]] });
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('LOCK_EXPIRED');
    expect([...res.body.details.seatIds].sort()).toEqual([seats[1], seats[2], seats[3]].sort());
    expect(statusOf(res.body.details.snapshot, seats[0])).toBe('LOCKED_BY_ME');
    expect(statusOf(res.body.details.snapshot, seats[1])).toBe('AVAILABLE');
    // Nothing was sold; Alice keeps her live lock.
    expect(await db('bookings').count('* as n').first()).toEqual({ n: 0 });
    expect((await db('seats').where({ id: seats[0] }).first()).status).toBe('LOCKED');
  });

  it('rejects seats of another event (422 INVALID_SEATS)', async () => {
    const other = await insertEvent(org.id);
    const otherSeat = (await seatIds(other.id))[0];
    await lockSeats(alice.token, eventId, [seats[0]]);
    const res = await checkout(alice.token, eventId, { seatIds: [seats[0], otherSeat] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('INVALID_SEATS');
  });

  it('payment failure rolls back: locks stay, promo not used, then retry succeeds', async () => {
    await insertPromo(eventId, 'SAVE10');
    await lockSeats(alice.token, eventId, [seats[0]]);
    const checkoutId = randomUUID();
    const fail = await checkout(alice.token, eventId, { seatIds: [seats[0]], checkoutId, promoCode: 'SAVE10', simulate: 'fail' });
    expect(fail.status).toBe(402);
    expect(fail.body.code).toBe('PAYMENT_FAILED');
    expect(statusOf(fail.body.details.snapshot, seats[0])).toBe('LOCKED_BY_ME');
    expect(await promoUsed('SAVE10')).toBe(0);
    expect((await db('seats').where({ id: seats[0] }).first()).status).toBe('LOCKED');

    const ok = await checkout(alice.token, eventId, { seatIds: [seats[0]], checkoutId, promoCode: 'save10' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ discount: 20000, totalPaid: 180000, promoCode: 'SAVE10' });
    expect(await promoUsed('SAVE10')).toBe(1);
  });

  it('is idempotent: same checkoutId and seats returns the same booking with 200', async () => {
    await lockSeats(alice.token, eventId, [seats[0], seats[1]]);
    const checkoutId = randomUUID();
    const first = await checkout(alice.token, eventId, { seatIds: [seats[0], seats[1]], checkoutId });
    const again = await checkout(alice.token, eventId, { seatIds: [seats[1], seats[0]], checkoutId });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(await db('bookings').count('* as n').first()).toEqual({ n: 1 });
  });

  it('rejects a reused checkoutId with different seats (409 CHECKOUT_ID_REUSED)', async () => {
    await lockSeats(alice.token, eventId, [seats[0], seats[1]]);
    const checkoutId = randomUUID();
    await checkout(alice.token, eventId, { seatIds: [seats[0]], checkoutId });
    const res = await checkout(alice.token, eventId, { seatIds: [seats[1]], checkoutId });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CHECKOUT_ID_REUSED');
  });

  it('tells PROMO_INVALID (missing, inactive, expired) apart from PROMO_EXHAUSTED', async () => {
    await insertPromo(eventId, 'OFF', { active: false });
    await insertPromo(eventId, 'OLD', { validToSql: "now() - interval '1 minute'" });
    await insertPromo(eventId, 'ONCE', { maxUses: 1 });
    await lockSeats(alice.token, eventId, [seats[0]]);
    await lockSeats(bob.token, eventId, [seats[1]]);

    for (const code of ['NOPE', 'OFF', 'OLD']) {
      const res = await checkout(alice.token, eventId, { seatIds: [seats[0]], promoCode: code });
      expect(res.status, code).toBe(422);
      expect(res.body.code).toBe('PROMO_INVALID');
    }
    expect((await checkout(bob.token, eventId, { seatIds: [seats[1]], promoCode: 'ONCE' })).status).toBe(201);
    const exhausted = await checkout(alice.token, eventId, { seatIds: [seats[0]], promoCode: 'ONCE' });
    expect(exhausted.status).toBe(409);
    expect(exhausted.body.code).toBe('PROMO_EXHAUSTED');
    expect(await promoUsed('ONCE')).toBe(1);
  });

  it('caps a fixed promo at the subtotal: total ৳0', async () => {
    await insertPromo(eventId, 'FLAT1000', { type: 'FIXED', value: 100000 });
    await lockSeats(alice.token, eventId, [seats[5]]);
    const res = await checkout(alice.token, eventId, { seatIds: [seats[5]], promoCode: 'FLAT1000' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ subtotal: 80000, discount: 80000, totalPaid: 0 });
  });

  it('returns 422 EVENT_CLOSED with a snapshot when the event is cancelled', async () => {
    await lockSeats(alice.token, eventId, [seats[0]]);
    await sqlWrite(`UPDATE events SET status = 'CANCELLED', cancelled_at = now() WHERE id = ?`, [eventId]);
    const res = await checkout(alice.token, eventId, { seatIds: [seats[0]] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('EVENT_CLOSED');
    expect(res.body.details.snapshot.bookable).toBe(false);
  });

  it('validates the body', async () => {
    const dup = await checkout(alice.token, eventId, { seatIds: [seats[0], seats[0]] });
    expect(dup.status).toBe(400);
    const none = await checkout(alice.token, eventId, { seatIds: [] });
    expect(none.status).toBe(400);
    const bad = await api('POST', `/api/v1/events/${eventId}/checkout`, {
      token: alice.token,
      body: { checkoutId: 'x', seatIds: [seats[0]], simulate: 'maybe' },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_ERROR');
  });
});
