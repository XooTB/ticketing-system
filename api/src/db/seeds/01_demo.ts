import type { Knex } from 'knex';
import bcrypt from 'bcryptjs';
import { insertSeatGrid } from '../seats-sql.js';

// Runs on every API start, so it only seeds an empty database.
// It never wipes data that already exists.
export async function seed(knex: Knex): Promise<void> {
  const existing = await knex('users').where({ email: 'organizer@demo.com' }).first();
  if (existing) return;

  const hash = await bcrypt.hash('password123', 10);

  await knex.transaction(async (trx) => {
    const [organizer] = await trx('users')
      .insert({ name: 'Demo Organizer', email: 'organizer@demo.com', password_hash: hash, role: 'ORGANIZER' })
      .returning('id');
    await trx('users').insert({
      name: 'Demo Customer',
      email: 'customer@demo.com',
      password_hash: hash,
      role: 'CUSTOMER',
    });

    // Prices in paisa: VIP ৳2,000, Regular ৳800. Start time from the DB clock.
    const {
      rows: [event],
    } = await trx.raw(
      `INSERT INTO events (organizer_id, title, venue, starts_at, vip_price, regular_price)
       VALUES (?, 'Winter Concert', 'City Hall, Dhaka', now() + interval '30 days', 200000, 80000)
       RETURNING id`,
      [organizer.id],
    );

    await insertSeatGrid(trx, event.id, 10, 10, 2);

    await trx('promo_codes').insert([
      { event_id: event.id, code: 'WELCOME10', type: 'PERCENT', value: 10, max_uses: 100 },
      { event_id: event.id, code: 'LIMITED5', type: 'PERCENT', value: 20, max_uses: 5 },
      { event_id: event.id, code: 'FLAT1000', type: 'FIXED', value: 100000, max_uses: 50 },
    ]);
  });
}
