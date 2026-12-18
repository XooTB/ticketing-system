import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE users (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
      email         text NOT NULL UNIQUE CHECK (email = lower(email)),
      password_hash text NOT NULL,
      role          text NOT NULL CHECK (role IN ('CUSTOMER', 'ORGANIZER')),
      created_at    timestamptz NOT NULL DEFAULT now()
    )
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE users');
}
