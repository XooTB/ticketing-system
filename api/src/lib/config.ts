// All settings come from the environment. The defaults match docker-compose
// so `npm run dev` and `npm test` work on the host without a .env loader.
const env = process.env;

export const config = {
  databaseUrl: env.DATABASE_URL ?? 'postgres://ticketing:ticketing@localhost:5433/ticketing',
  testDatabaseUrl:
    env.TEST_DATABASE_URL ?? 'postgres://ticketing:ticketing@localhost:5433/ticketing_test',
  jwtSecret: env.JWT_SECRET ?? 'dev-only-secret-change-me',
  lockMinutes: Number(env.LOCK_MINUTES ?? 10),
  dbPoolMax: Number(env.DB_POOL_MAX ?? 20),
  port: Number(env.PORT ?? 3000),
};

/** Lock duration in seconds. make_interval(mins =>) only takes integers, secs => takes decimals. */
export function lockSeconds(): number {
  return config.lockMinutes * 60;
}
