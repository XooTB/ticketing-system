import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE events (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organizer_id  uuid NOT NULL REFERENCES users(id),
      title         text NOT NULL,
      venue         text NOT NULL,
      starts_at     timestamptz NOT NULL,
      status        text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED', 'CANCELLED')),
      cancelled_at  timestamptz,
      vip_price     integer NOT NULL CHECK (vip_price > 0),
      regular_price integer NOT NULL CHECK (regular_price > 0),
      created_at    timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT events_cancelled_at_matches_status
        CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
    );
    CREATE INDEX events_starts_at_idx ON events (starts_at);
    CREATE INDEX events_organizer_id_idx ON events (organizer_id);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE events');
}
