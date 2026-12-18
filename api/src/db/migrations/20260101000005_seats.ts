import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE seats (
      id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id       uuid NOT NULL REFERENCES events(id),
      row_label      text NOT NULL,
      seat_number    integer NOT NULL CHECK (seat_number > 0),
      tier           text NOT NULL CHECK (tier IN ('VIP', 'REGULAR')),
      status         text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'LOCKED', 'SOLD')),
      locked_by      uuid REFERENCES users(id),
      locked_until   timestamptz,
      booking_id     uuid REFERENCES bookings(id),
      available_from timestamptz,
      CONSTRAINT seats_event_row_number_unique UNIQUE (event_id, row_label, seat_number),
      -- One rule per status, so a seat can never be in an impossible state.
      CONSTRAINT seats_available_fields CHECK (
        status <> 'AVAILABLE' OR (locked_by IS NULL AND locked_until IS NULL AND booking_id IS NULL)
      ),
      CONSTRAINT seats_locked_fields CHECK (
        status <> 'LOCKED' OR (locked_by IS NOT NULL AND locked_until IS NOT NULL
                               AND booking_id IS NULL AND available_from IS NULL)
      ),
      CONSTRAINT seats_sold_fields CHECK (
        status <> 'SOLD' OR (booking_id IS NOT NULL AND locked_by IS NULL
                             AND locked_until IS NULL AND available_from IS NULL)
      )
    );
    CREATE INDEX seats_event_id_idx ON seats (event_id);
    CREATE INDEX seats_locked_by_idx ON seats (locked_by);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE seats');
}
