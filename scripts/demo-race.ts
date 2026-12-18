// One-command overbooking demo: runs load-test scenario A (60 users try to lock
// the same seat at the same moment) against the running stack and prints one line.
// Run: npm run demo:race (in /scripts). Needs `docker compose up -d`.
// Exits 1 if anything other than exactly one winner happened.
import { db, organizerToken, scenarioA } from './load-test.js';

async function main() {
  await db.connect();
  console.log('60 users are trying to grab the same seat at the same moment…');
  const r = await scenarioA(await organizerToken());
  const booked = r.statuses[200] ?? 0;
  const rejected = r.statuses[409] ?? 0;
  const others = r.requests - booked - rejected;
  const pass = r.checks.every((c) => c.pass);

  console.log(
    `${r.requests} users, same seat → ${booked} booked, ${rejected} rejected` +
      (others ? `, ${others} other` : '') +
      ` (${r.ms} ms)`,
  );
  for (const c of r.checks) console.log(`  ${c.pass ? '✓' : '✗'} ${c.name} (${c.detail})`);
  console.log(pass ? 'No overbooking.' : 'FAILED: see the checks above.');
  await db.end();
  process.exit(pass ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  console.error('Is the app running? Start it with: docker compose up -d');
  await db.end().catch(() => {});
  process.exit(1);
});
