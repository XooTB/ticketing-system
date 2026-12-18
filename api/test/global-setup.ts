// Migrates the test database from scratch once per run.
export async function setup(): Promise<void> {
  process.env.NODE_ENV = 'test';
  const { db } = await import('../src/db/knex.js');
  try {
    await db.migrate.rollback({}, true);
    await db.migrate.latest();
  } finally {
    await db.destroy();
  }
}
