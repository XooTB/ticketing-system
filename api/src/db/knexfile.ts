import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Knex } from 'knex';
import { config } from '../lib/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function knexConfig(connectionString: string): Knex.Config {
  return {
    client: 'pg',
    connection: connectionString,
    pool: {
      min: 0,
      max: config.dbPoolMax,
      // The DB clock is the only clock; keep every session in UTC.
      afterCreate: (conn: any, done: (err: Error | null, conn: any) => void) => {
        conn.query("SET TIME ZONE 'UTC'", (err: Error | null) => done(err, conn));
      },
    },
    migrations: {
      directory: path.join(here, 'migrations'),
      loadExtensions: ['.ts'],
      tableName: 'knex_migrations',
    },
    seeds: {
      directory: path.join(here, 'seeds'),
      loadExtensions: ['.ts'],
    },
  };
}

export default knexConfig(config.databaseUrl);
