import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE bookings (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id      uuid NOT NULL REFERENCES events(id),
      user_id       uuid NOT NULL REFERENCES users(id),
      checkout_id   uuid NOT NULL,
      status        text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'REFUNDED')),
      subtotal      integer NOT NULL CHECK (subtotal >= 0),
      discount      integer NOT NULL CHECK (discount >= 0 AND discount <= subtotal),
      total_paid    integer NOT NULL,
      promo_code_id uuid REFERENCES promo_codes(id),
      refund_amount integer NOT NULL DEFAULT 0,
      refund_reason text CHECK (refund_reason IN ('USER_CANCELLED', 'EVENT_CANCELLED')),
      refunded_at   timestamptz,
      created_at    timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT bookings_user_checkout_unique UNIQUE (user_id, checkout_id),
      CONSTRAINT bookings_total_paid_check CHECK (total_paid = subtotal - discount),
      CONSTRAINT bookings_refund_amount_check CHECK (refund_amount >= 0 AND refund_amount <= total_paid),
      CONSTRAINT bookings_status_fields_check CHECK (
        (status = 'CONFIRMED' AND refund_amount = 0 AND refund_reason IS NULL AND refunded_at IS NULL)
        OR (status = 'REFUNDED' AND refund_reason IS NOT NULL AND refunded_at IS NOT NULL)
      )
    );
    CREATE INDEX bookings_user_created_idx ON bookings (user_id, created_at DESC);
    CREATE INDEX bookings_event_id_idx ON bookings (event_id);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE bookings');
}
