import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, buy, db, insertEvent, insertPromo, lockSeats, makeUser, seatIds, truncateAll, sqlWrite } from './helpers.js';

afterAll(() => db.destroy());
beforeEach(truncateAll);

describe('organizer report', () => {
  it('matches hand-calculated numbers', async () => {
    const org = await makeUser('org@test.com', 'ORGANIZER');
    const alice = await makeUser('alice@test.com');
    const bob = await makeUser('bob@test.com');
    const carol = await makeUser('carol@test.com');
    const eventId = (await insertEvent(org.id)).id; // row A: 5 VIP (৳2000), row B: 5 REGULAR (৳800)
    const s = await seatIds(eventId);
    await insertPromo(eventId, 'SAVE10');

    // Alice: A1 + B1 = 280000, 10% off -> discount 28000, paid 252000
    await buy(alice.token, eventId, [s[0], s[5]], 'SAVE10');
    // Bob: B2 = 80000, then cancels -> refund 72000, B2 on hold
    const bobs = await buy(bob.token, eventId, [s[6]]);
    await api('POST', `/api/v1/bookings/${bobs.id}/cancel`, { token: bob.token });
    // Carol: holds B3 (live), and an expired lock on B4 counts as available
    await lockSeats(carol.token, eventId, [s[7], s[8]]);
    await sqlWrite(`UPDATE seats SET locked_until = now() - interval '1 second' WHERE id = ?`, [s[8]]);

    const res = await api('GET', `/api/v1/organizer/events/${eventId}/report`, { token: org.token });
    expect(res.status).toBe(200);
    expect(res.body.tiers).toEqual([
      { tier: 'VIP', total: 5, sold: 1, lockedNow: 0, onRefundHold: 0, availableNow: 4 },
      { tier: 'REGULAR', total: 5, sold: 1, lockedNow: 1, onRefundHold: 1, availableNow: 2 },
    ]);
    // kept = 332000 - 72000 = 260000; fee = 26000; payout = 234000
    expect(res.body.money).toEqual({
      bookings: 2,
      confirmedBookings: 1,
      refundedBookings: 1,
      gross: 360000,
      discounts: 28000,
      totalPaid: 332000,
      refunded: 72000,
      kept: 260000,
      platformFee: 26000,
      organizerPayout: 234000,
    });
  });

  it('rounds the fee half-up once on the total, and is owner-only', async () => {
    const org = await makeUser('org@test.com', 'ORGANIZER');
    const other = await makeUser('org2@test.com', 'ORGANIZER');
    const alice = await makeUser('alice@test.com');
    const eventId = (await insertEvent(org.id)).id;
    const s = await seatIds(eventId);
    // 99% off 80000 -> discount 79200, paid 800; fee 80, payout 720
    await insertPromo(eventId, 'BIG', { value: 99 });
    await buy(alice.token, eventId, [s[5]], 'BIG');
    await sqlWrite(`UPDATE bookings SET subtotal = 80005, total_paid = 805 WHERE event_id = ?`, [eventId]);
    const res = await api('GET', `/api/v1/organizer/events/${eventId}/report`, { token: org.token });
    expect(res.body.money).toMatchObject({ kept: 805, platformFee: 81, organizerPayout: 724 }); // 80.5 -> 81

    expect((await api('GET', `/api/v1/organizer/events/${eventId}/report`, { token: other.token })).status).toBe(404);
    expect((await api('GET', `/api/v1/organizer/events/${eventId}/report`, { token: alice.token })).status).toBe(403);
  });
});
