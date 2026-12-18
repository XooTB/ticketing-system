import { db } from './knex.js';

const cmd = process.argv[2] ?? 'latest';

try {
  if (cmd === 'latest') {
    const [batch, files] = await db.migrate.latest();
    console.log(`migrate latest: batch ${batch}, ${files.length} file(s)`, files);
  } else if (cmd === 'rollback') {
    const [batch, files] = await db.migrate.rollback({}, true);
    console.log(`migrate rollback all: batch ${batch}, ${files.length} file(s)`, files);
  } else {
    throw new Error(`unknown command: ${cmd} (use latest | rollback)`);
  }
} finally {
  await db.destroy();
}
