import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE promo_codes (
      id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id   uuid NOT NULL REFERENCES events(id),
      code       text NOT NULL CHECK (code = upper(code) AND length(code) > 0),
      type       text NOT NULL CHECK (type IN ('PERCENT', 'FIXED')),
      value      integer NOT NULL,
      max_uses   integer NOT NULL CHECK (max_uses > 0),
      used_count integer NOT NULL DEFAULT 0,
      valid_to   timestamptz,
      active     boolean NOT NULL DEFAULT true,
      CONSTRAINT promo_codes_event_code_unique UNIQUE (event_id, code),
      CONSTRAINT promo_codes_value_check
        CHECK ((type = 'PERCENT' AND value BETWEEN 1 AND 100) OR (type = 'FIXED' AND value > 0)),
      CONSTRAINT promo_codes_used_count_check CHECK (used_count >= 0 AND used_count <= max_uses)
    );
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE promo_codes');
}
