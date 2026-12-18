import { describe, expect, it } from 'vitest';
import { createCache } from '../src/lib/cache.js';

type V = { n: number; ttlMs: number };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('seat-map cache', () => {
  it('serves from cache until the TTL from the loaded value passes', async () => {
    let now = 0;
    let loads = 0;
    const cache = createCache<V>(async () => ({ n: ++loads, ttlMs: 1000 }), () => now);
    expect((await cache.getOrLoad('e'))!.n).toBe(1);
    now = 999;
    expect((await cache.getOrLoad('e'))!.n).toBe(1);
    now = 1000;
    expect((await cache.getOrLoad('e'))!.n).toBe(2);
  });

  it('does not cache a value with ttlMs = 0 or a missing event', async () => {
    let loads = 0;
    const cache = createCache<V>(async (k) => (k === 'missing' ? null : { n: ++loads, ttlMs: 0 }), () => 0);
    await cache.getOrLoad('e');
    await cache.getOrLoad('e');
    expect(loads).toBe(2);
    expect(await cache.getOrLoad('missing')).toBeNull();
  });

  it('shares one in-flight load between concurrent callers', async () => {
    let loads = 0;
    const d = deferred<V>();
    const cache = createCache<V>(async () => {
      loads++;
      return d.promise;
    });
    const a = cache.getOrLoad('e');
    const b = cache.getOrLoad('e');
    d.resolve({ n: 1, ttlMs: 1000 });
    expect(await a).toBe(await b);
    expect(loads).toBe(1);
  });

  it('invalidate drops the entry', async () => {
    let loads = 0;
    const cache = createCache<V>(async () => ({ n: ++loads, ttlMs: 10_000 }), () => 0);
    await cache.getOrLoad('e');
    cache.invalidate('e');
    expect((await cache.getOrLoad('e'))!.n).toBe(2);
  });

  it('generation guard: a load that started before an invalidation is not stored', async () => {
    const pending: ReturnType<typeof deferred<V>>[] = [];
    const cache = createCache<V>(
      () => {
        const d = deferred<V>();
        pending.push(d);
        return d.promise;
      },
      () => 0,
    );
    const stale = cache.getOrLoad('e'); // load #1 starts (pre-write data)
    cache.invalidate('e'); // a write commits
    const fresh = cache.getOrLoad('e'); // must not join load #1
    expect(pending).toHaveLength(2);

    pending[1].resolve({ n: 2, ttlMs: 10_000 });
    pending[0].resolve({ n: 1, ttlMs: 10_000 }); // the slow, stale load finishes last
    expect((await stale)!.n).toBe(1); // its own caller still gets an answer
    expect((await fresh)!.n).toBe(2);
    expect((await cache.getOrLoad('e'))!.n).toBe(2); // the stale rows were never cached
  });

  it('keys are independent', async () => {
    const cache = createCache<V>(async (k) => ({ n: k === 'a' ? 1 : 2, ttlMs: 10_000 }), () => 0);
    await cache.getOrLoad('a');
    cache.invalidate('b');
    expect((await cache.getOrLoad('a'))!.n).toBe(1);
  });
});
