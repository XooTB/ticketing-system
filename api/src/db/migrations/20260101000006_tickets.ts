import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE tickets (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id  uuid NOT NULL REFERENCES bookings(id),
      seat_id     uuid NOT NULL REFERENCES seats(id),
      price       integer NOT NULL CHECK (price > 0),
      ticket_code text NOT NULL UNIQUE,
      status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REFUNDED'))
    );
    CREATE INDEX tickets_booking_id_idx ON tickets (booking_id);
    -- The final guard against overbooking: the database itself refuses
    -- a second ACTIVE ticket for the same seat.
    CREATE UNIQUE INDEX tickets_one_active_per_seat ON tickets (seat_id) WHERE status = 'ACTIVE';
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE tickets');
}
