import type { Knex } from 'knex';
import bcrypt from 'bcryptjs';
import { insertSeatGrid } from '../seats-sql.js';
import { newTicketCode } from '../../modules/checkout/repo.js';

// Runs on every API start. It only adds demo users and events that are missing
// (matched by email / title) and never changes or wipes data that already exists.
// Start times are relative to the DB clock at the moment an event is first created;
// `docker compose down -v && docker compose up -d` recreates them fresh.

type DemoEvent = {
  title: string;
  venue: string;
  startsIn: string; // Postgres interval added to now(); negative = already started
  vipPrice: number; // paisa
  regularPrice: number; // paisa
  rows: number;
  seatsPerRow: number;
  vipRows: number;
  promos?: { code: string; type: 'PERCENT' | 'FIXED'; value: number; max_uses: number }[];
  customerSeats?: string[]; // e.g. ['C5', 'C6'] → a paid booking for customer@demo.com
};

const EVENTS: DemoEvent[] = [
  {
    title: 'Winter Concert',
    venue: 'City Hall, Dhaka',
    startsIn: '30 days',
    vipPrice: 200000,
    regularPrice: 80000,
    rows: 10,
    seatsPerRow: 10,
    vipRows: 2,
    promos: [
      { code: 'WELCOME10', type: 'PERCENT', value: 10, max_uses: 100 },
      { code: 'LIMITED5', type: 'PERCENT', value: 20, max_uses: 5 },
      { code: 'FLAT1000', type: 'FIXED', value: 100000, max_uses: 50 },
    ],
  },
  {
    // Inside the 12 h cancel cut-off: My Bookings shows "Cancellation closed".
    title: 'Rooftop Jazz Night',
    venue: 'Gulshan Rooftop, Dhaka',
    startsIn: '6 hours',
    vipPrice: 150000,
    regularPrice: 60000,
    rows: 5,
    seatsPerRow: 10,
    vipRows: 1,
    customerSeats: ['C5', 'C6'],
  },
  {
    // Already started: the seat map is read-only.
    title: 'Morning Theatre Matinee',
    venue: 'Shilpakala Academy, Dhaka',
    startsIn: '-1 hour',
    vipPrice: 120000,
    regularPrice: 50000,
    rows: 5,
    seatsPerRow: 10,
    vipRows: 1,
    customerSeats: ['A3', 'A4'],
  },
];

async function ensureUser(
  knex: Knex,
  hash: string,
  u: { name: string; email: string; role: 'CUSTOMER' | 'ORGANIZER' },
): Promise<string> {
  const existing = await knex('users').where({ email: u.email }).first('id');
  if (existing) return existing.id;
  const [row] = await knex('users')
    .insert({ ...u, password_hash: hash })
    .returning('id');
  return row.id;
}

/** A confirmed, fully paid booking for the given seats, as checkout would create it. */
async function insertPaidBooking(trx: Knex.Transaction, eventId: string, userId: string, labels: string[]) {
  const seats: { id: string; price: number }[] = (
    await trx.raw(
      `SELECT s.id, CASE s.tier WHEN 'VIP' THEN e.vip_price ELSE e.regular_price END AS price
       FROM seats s JOIN events e ON e.id = s.event_id
       WHERE s.event_id = ? AND s.row_label || s.seat_number = ANY(?)
       ORDER BY s.id`,
      [eventId, labels],
    )
  ).rows;
  const subtotal = seats.reduce((sum, s) => sum + s.price, 0);
  const [booking] = await trx('bookings')
    .insert({
      event_id: eventId,
      user_id: userId,
      checkout_id: trx.raw('gen_random_uuid()'),
      subtotal,
      discount: 0,
      total_paid: subtotal,
    })
    .returning('id');
  await trx('tickets').insert(
    seats.map((s) => ({ booking_id: booking.id, seat_id: s.id, price: s.price, ticket_code: newTicketCode() })),
  );
  await trx('seats')
    .whereIn(
      'id',
      seats.map((s) => s.id),
    )
    .update({ status: 'SOLD', booking_id: booking.id });
}

export async function seed(knex: Knex): Promise<void> {
  const hash = await bcrypt.hash('password123', 10);
  const organizerId = await ensureUser(knex, hash, {
    name: 'Demo Organizer',
    email: 'organizer@demo.com',
    role: 'ORGANIZER',
  });
  const customerId = await ensureUser(knex, hash, {
    name: 'Demo Customer',
    email: 'customer@demo.com',
    role: 'CUSTOMER',
  });

  for (const ev of EVENTS) {
    const exists = await knex('events').where({ organizer_id: organizerId, title: ev.title }).first('id');
    if (exists) continue;

    await knex.transaction(async (trx) => {
      const {
        rows: [event],
      } = await trx.raw(
        `INSERT INTO events (organizer_id, title, venue, starts_at, vip_price, regular_price)
         VALUES (?, ?, ?, now() + ?::interval, ?, ?)
         RETURNING id`,
        [organizerId, ev.title, ev.venue, ev.startsIn, ev.vipPrice, ev.regularPrice],
      );
      await insertSeatGrid(trx, event.id, ev.rows, ev.seatsPerRow, ev.vipRows);
      if (ev.promos?.length) {
        await trx('promo_codes').insert(ev.promos.map((p) => ({ ...p, event_id: event.id })));
      }
      if (ev.customerSeats?.length) {
        await insertPaidBooking(trx, event.id, customerId, ev.customerSeats);
      }
    });
  }
}
