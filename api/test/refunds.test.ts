import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, buy, db, insertEvent, insertPromo, makeUser, seatIds, truncateAll, sqlWrite } from './helpers.js';

type U = Awaited<ReturnType<typeof makeUser>>;
let alice: U;
let bob: U;
let org: U;
let eventId: string;
let seats: string[]; // 0..4 VIP 2000 tk, 5..9 REGULAR 800 tk

const cancel = (token: string, id: string) => api('POST', `/api/v1/bookings/${id}/cancel`, { token });
const cancelEvent = (token: string, id = eventId) => api('POST', `/api/v1/organizer/events/${id}/cancel`, { token });
const setStartsIn = (interval: string) =>
  sqlWrite(`UPDATE events SET starts_at = now() + ?::interval WHERE id = ?`, [interval, eventId]);

beforeEach(async () => {
  await truncateAll();
  org = await makeUser('org@test.com', 'ORGANIZER');
  alice = await makeUser('alice@test.com');
  bob = await makeUser('bob@test.com');
  eventId = (await insertEvent(org.id)).id;
  seats = await seatIds(eventId);
});

afterAll(() => db.destroy());

describe('my bookings', () => {
  it('lists own bookings newest first with cancel info', async () => {
    const b1 = await buy(alice.token, eventId, [seats[0]]);
    const b2 = await buy(alice.token, eventId, [seats[5], seats[6]]);
    await buy(bob.token, eventId, [seats[7]]);

    const res = await api('GET', '/api/v1/my/bookings', { token: alice.token });
    expect(res.status).toBe(200);
    expect(res.body.map((b: any) => b.id)).toEqual([b2.id, b1.id]);
    expect(res.body[0]).toMatchObject({
      status: 'CONFIRMED',
      totalPaid: 160000,
      cancelRefundIfNow: 144000,
      refundAmount: 0,
      refundReason: null,
      event: { id: eventId, title: 'Test Event' },
    });
    expect(res.body[0].tickets.map((t: any) => `${t.row}${t.number}`)).toEqual(['B1', 'B2']);
    const { rows } = await db.raw(`SELECT starts_at - interval '12 hours' AS d FROM events WHERE id = ?`, [eventId]);
    expect(res.body[0].cancelDeadline).toBe(new Date(rows[0].d).toISOString());
  });

  it('shows cancelRefundIfNow = null after the deadline', async () => {
    await buy(alice.token, eventId, [seats[0]]);
    await setStartsIn('11 hours');
    const res = await api('GET', '/api/v1/my/bookings', { token: alice.token });
    expect(res.body[0].cancelRefundIfNow).toBeNull();
  });
});

describe('customer cancel', () => {
  it('refunds 90% of total_paid and puts seats on a 12 h hold', async () => {
    const booking = await buy(alice.token, eventId, [seats[0], seats[5]]);
    const res = await cancel(alice.token, booking.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'REFUNDED',
      totalPaid: 280000,
      refundAmount: 252000,
      refundReason: 'USER_CANCELLED',
      cancelRefundIfNow: null,
    });
    expect(res.body.tickets.every((t: any) => t.status === 'REFUNDED')).toBe(true);

    const { rows } = await db.raw(
      `SELECT status, booking_id, available_from - now() BETWEEN interval '11 hours 59 minutes' AND interval '12 hours' AS held
       FROM seats WHERE id = ANY(?::uuid[])`,
      [[seats[0], seats[5]]],
    );
    expect(rows).toEqual([
      { status: 'AVAILABLE', booking_id: null, held: true },
      { status: 'AVAILABLE', booking_id: null, held: true },
    ]);
    // Held seats show as SOLD and cannot be locked yet.
    const lock = await api('POST', `/api/v1/events/${eventId}/seats/${seats[0]}/lock`, { token: bob.token });
    expect(lock.status).toBe(409);
    expect(lock.body.details.snapshot.seats.find((s: any) => s.id === seats[0]).status).toBe('SOLD');
  });

  it('refunds 90% of the discounted amount and does not restore the promo use', async () => {
    await insertPromo(eventId, 'SAVE10', { maxUses: 3 });
    const booking = await buy(alice.token, eventId, [seats[5]], 'SAVE10');
    expect(booking).toMatchObject({ subtotal: 80000, discount: 8000, totalPaid: 72000 });
    const res = await cancel(alice.token, booking.id);
    expect(res.body.refundAmount).toBe(64800);
    expect((await db('promo_codes').where({ code: 'SAVE10' }).first()).used_count).toBe(1);
  });

  it('is idempotent: a second cancel never refunds twice', async () => {
    const booking = await buy(alice.token, eventId, [seats[5]]);
    const first = await cancel(alice.token, booking.id);
    const second = await cancel(alice.token, booking.id);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it('allows cancelling 12 h + 1 min before the start', async () => {
    const booking = await buy(alice.token, eventId, [seats[5]]);
    await setStartsIn('12 hours 1 minute');
    expect((await cancel(alice.token, booking.id)).status).toBe(200);
  });

  it('refuses cancelling 12 h - 1 min before the start', async () => {
    const booking = await buy(alice.token, eventId, [seats[5]]);
    await setStartsIn('11 hours 59 minutes');
    const res = await cancel(alice.token, booking.id);
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      code: 'CANCEL_NOT_ALLOWED',
      message: 'Bookings can only be cancelled up to 12 hours before the event',
    });
    expect((await db('bookings').where({ id: booking.id }).first()).status).toBe('CONFIRMED');
  });

  it('refuses cancelling after the event started', async () => {
    const booking = await buy(alice.token, eventId, [seats[5]]);
    await setStartsIn('-1 hour');
    expect((await cancel(alice.token, booking.id)).status).toBe(422);
  });

  it("returns 404 for another customer's booking", async () => {
    const booking = await buy(alice.token, eventId, [seats[5]]);
    const res = await cancel(bob.token, booking.id);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('BOOKING_NOT_FOUND');
  });
});

describe('organizer cancels the event', () => {
  it('refunds CONFIRMED bookings 100%, leaves USER_CANCELLED ones, clears all seats', async () => {
    await insertPromo(eventId, 'SAVE10');
    const kept = await buy(alice.token, eventId, [seats[0], seats[5]], 'SAVE10'); // 280000 - 28000
    const cancelled = await buy(bob.token, eventId, [seats[6]]);
    await cancel(bob.token, cancelled.id); // 90% of 80000
    await api('POST', `/api/v1/events/${eventId}/seats/${seats[9]}/lock`, { token: bob.token });

    const res = await cancelEvent(org.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ refundedBookings: 1, refundedAmount: 252000 });
    expect(res.body.event).toMatchObject({ status: 'CANCELLED', cancelled: true, bookable: false });

    const a = await db('bookings').where({ id: kept.id }).first();
    expect(a).toMatchObject({ status: 'REFUNDED', refund_amount: 252000, refund_reason: 'EVENT_CANCELLED' });
    const b = await db('bookings').where({ id: cancelled.id }).first();
    expect(b).toMatchObject({ refund_amount: 72000, refund_reason: 'USER_CANCELLED' });

    expect(await db('tickets').where({ status: 'ACTIVE' }).count('* as n').first()).toEqual({ n: 0 });
    const { rows } = await db.raw(
      `SELECT count(*) FILTER (WHERE status <> 'AVAILABLE' OR locked_by IS NOT NULL)::int AS busy,
              count(*) FILTER (WHERE available_from > now())::int AS held
       FROM seats WHERE event_id = ?`,
      [eventId],
    );
    expect(rows[0]).toEqual({ busy: 0, held: 3 }); // 2 just refunded + 1 from Bob's own cancel
    expect((await db('promo_codes').where({ code: 'SAVE10' }).first()).used_count).toBe(1);

    const mine = await api('GET', '/api/v1/my/bookings', { token: alice.token });
    expect(mine.body[0]).toMatchObject({ status: 'REFUNDED', refundAmount: 252000, refundReason: 'EVENT_CANCELLED' });
  });

  it('is idempotent and refuses a started event', async () => {
    await buy(alice.token, eventId, [seats[0]]);
    expect((await cancelEvent(org.token)).body.refundedBookings).toBe(1);
    const again = await cancelEvent(org.token);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ refundedBookings: 0, refundedAmount: 0 });

    const other = await insertEvent(org.id, { startsIn: '-1 hour' });
    const started = await cancelEvent(org.token, other.id);
    expect(started.status).toBe(422);
    expect(started.body.code).toBe('EVENT_CLOSED');
  });

  it("returns 404 for another organizer's event and 403 for customers", async () => {
    const otherOrg = await makeUser('org2@test.com', 'ORGANIZER');
    const res = await cancelEvent(otherOrg.token);
    expect(res.status).toBe(404);
    expect((await cancelEvent(alice.token)).status).toBe(403);
    expect((await db('events').where({ id: eventId }).first()).status).toBe('PUBLISHED');
  });
});
