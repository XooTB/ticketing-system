import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { api, db, insertEvent, makeUser, truncateAll } from './helpers.js';

type U = Awaited<ReturnType<typeof makeUser>>;
let org: U;
let otherOrg: U;
let alice: U;

const futureIso = async (interval: string) =>
  new Date((await db.raw(`SELECT now() + ?::interval AS t`, [interval])).rows[0].t).toISOString();

const eventBody = async (over: Record<string, unknown> = {}) => ({
  title: 'Spring Gala',
  venue: 'Hall 1',
  startsAt: await futureIso('10 days'),
  vipPrice: 150000,
  regularPrice: 50000,
  rows: 3,
  seatsPerRow: 4,
  vipRows: 1,
  ...over,
});

beforeEach(async () => {
  await truncateAll();
  org = await makeUser('org@test.com', 'ORGANIZER');
  otherOrg = await makeUser('org2@test.com', 'ORGANIZER');
  alice = await makeUser('alice@test.com');
});

afterAll(() => db.destroy());

describe('organizer events', () => {
  it('creates an event with its seat grid', async () => {
    const res = await api('POST', '/api/v1/organizer/events', { token: org.token, body: await eventBody() });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Spring Gala', bookable: true, vipPrice: 150000 });
    const { rows } = await db.raw(
      `SELECT row_label, tier, count(*)::int AS n FROM seats WHERE event_id = ? GROUP BY 1, 2 ORDER BY 1`,
      [res.body.id],
    );
    expect(rows).toEqual([
      { row_label: 'A', tier: 'VIP', n: 4 },
      { row_label: 'B', tier: 'REGULAR', n: 4 },
      { row_label: 'C', tier: 'REGULAR', n: 4 },
    ]);
    const mine = await api('GET', '/api/v1/organizer/events', { token: org.token });
    expect(mine.body.map((e: any) => e.id)).toEqual([res.body.id]);
    const theirs = await api('GET', '/api/v1/organizer/events', { token: otherOrg.token });
    expect(theirs.body).toEqual([]);
  });

  it('rejects a start time in the past (DB clock) and bad grids', async () => {
    const past = await api('POST', '/api/v1/organizer/events', {
      token: org.token,
      body: await eventBody({ startsAt: '2000-01-01T00:00:00Z' }),
    });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe('START_IN_PAST');
    for (const bad of [{ rows: 27 }, { seatsPerRow: 31 }, { vipRows: 4 }, { vipPrice: 0 }, { startsAt: 'tomorrow' }]) {
      const res = await api('POST', '/api/v1/organizer/events', { token: org.token, body: await eventBody(bad) });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('is ORGANIZER only', async () => {
    const res = await api('POST', '/api/v1/organizer/events', { token: alice.token, body: await eventBody() });
    expect(res.status).toBe(403);
  });
});

describe('promos', () => {
  it('adds a promo (uppercased) and refuses duplicates', async () => {
    const ev = await insertEvent(org.id);
    const res = await api('POST', `/api/v1/organizer/events/${ev.id}/promos`, {
      token: org.token,
      body: { code: 'spring20', type: 'PERCENT', value: 20, maxUses: 5 },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ code: 'SPRING20', usedCount: 0, maxUses: 5, active: true });
    const dup = await api('POST', `/api/v1/organizer/events/${ev.id}/promos`, {
      token: org.token,
      body: { code: 'SPRING20', type: 'FIXED', value: 100, maxUses: 5 },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('PROMO_CODE_TAKEN');
  });

  it('validates percent range', async () => {
    const ev = await insertEvent(org.id);
    const res = await api('POST', `/api/v1/organizer/events/${ev.id}/promos`, {
      token: org.token,
      body: { code: 'TOOBIG', type: 'PERCENT', value: 150, maxUses: 5 },
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for another organizer's event", async () => {
    const ev = await insertEvent(otherOrg.id);
    const res = await api('POST', `/api/v1/organizer/events/${ev.id}/promos`, {
      token: org.token,
      body: { code: 'X', type: 'FIXED', value: 100, maxUses: 1 },
    });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('EVENT_NOT_FOUND');
  });
});
