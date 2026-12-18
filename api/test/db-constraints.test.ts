import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, insertEvent, insertUser, seatIds, truncateAll } from './helpers.js';

let userId: string;
let eventId: string;
let seats: string[];

beforeEach(async () => {
  await truncateAll();
  const org = await insertUser('org@test.com', 'ORGANIZER');
  const cust = await insertUser('cust@test.com');
  userId = cust.id;
  eventId = (await insertEvent(org.id)).id;
  seats = await seatIds(eventId);
});

afterAll(async () => {
  await db.destroy();
});

async function insertBooking(subtotal = 80000, discount = 0) {
  const [b] = await db('bookings')
    .insert({
      event_id: eventId,
      user_id: userId,
      checkout_id: randomUUID(),
      subtotal,
      discount,
      total_paid: subtotal - discount,
    })
    .returning('id');
  return b.id as string;
}

describe('database constraints', () => {
  it('refuses a second ACTIVE ticket for the same seat', async () => {
    const b1 = await insertBooking();
    const b2 = await insertBooking();
    await db('tickets').insert({ booking_id: b1, seat_id: seats[0], price: 80000, ticket_code: 'AAAAAAAA' });
    await expect(
      db('tickets').insert({ booking_id: b2, seat_id: seats[0], price: 80000, ticket_code: 'BBBBBBBB' }),
    ).rejects.toThrow(/tickets_one_active_per_seat/);
  });

  it('allows a new ACTIVE ticket once the old one is REFUNDED', async () => {
    const b1 = await insertBooking();
    const b2 = await insertBooking();
    await db('tickets').insert({ booking_id: b1, seat_id: seats[0], price: 80000, ticket_code: 'AAAAAAAA', status: 'REFUNDED' });
    await db('tickets').insert({ booking_id: b2, seat_id: seats[0], price: 80000, ticket_code: 'BBBBBBBB' });
  });

  it('refuses a booking with discount > subtotal', async () => {
    await expect(insertBooking(80000, 90000)).rejects.toThrow(/check constraint/);
  });

  it('refuses a booking whose total_paid is not subtotal - discount', async () => {
    await expect(
      db('bookings').insert({
        event_id: eventId, user_id: userId, checkout_id: randomUUID(),
        subtotal: 1000, discount: 0, total_paid: 500,
      }),
    ).rejects.toThrow(/bookings_total_paid_check/);
  });

  it('refuses a REFUNDED booking without a reason', async () => {
    const id = await insertBooking();
    await expect(db('bookings').where({ id }).update({ status: 'REFUNDED' })).rejects.toThrow(
      /bookings_status_fields_check/,
    );
  });

  it('refuses impossible seat states', async () => {
    // LOCKED without an expiry
    await expect(
      db('seats').where({ id: seats[0] }).update({ status: 'LOCKED', locked_by: userId }),
    ).rejects.toThrow(/seats_locked_fields/);
    // AVAILABLE but still holding a lock owner
    await expect(db('seats').where({ id: seats[0] }).update({ locked_by: userId })).rejects.toThrow(
      /seats_available_fields/,
    );
    // SOLD without a booking
    await expect(db('seats').where({ id: seats[0] }).update({ status: 'SOLD' })).rejects.toThrow(
      /seats_sold_fields/,
    );
  });

  it('refuses a promo used beyond max_uses and lowercase codes', async () => {
    await expect(
      db('promo_codes').insert({ event_id: eventId, code: 'X', type: 'PERCENT', value: 10, max_uses: 1, used_count: 2 }),
    ).rejects.toThrow(/promo_codes_used_count_check/);
    await expect(
      db('promo_codes').insert({ event_id: eventId, code: 'low', type: 'PERCENT', value: 10, max_uses: 1 }),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db('promo_codes').insert({ event_id: eventId, code: 'BIG', type: 'PERCENT', value: 101, max_uses: 1 }),
    ).rejects.toThrow(/promo_codes_value_check/);
  });
});
