import { db } from './knex.js';

try {
  const [files] = await db.seed.run();
  console.log('seeds run:', files);
} finally {
  await db.destroy();
}
