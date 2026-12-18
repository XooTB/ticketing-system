// A tiny per-event cache for the seat map. Only seat-map reads use it; lock,
// unlock, checkout and refunds always decide with SQL against Postgres.
//
// - TTL comes from the loaded value (ttlMs, computed by the DB): min(30 s, time
//   until the next lock expiry / hold end / event start). performance.now() only
//   measures how long an entry has lived; it never decides a business rule.
// - Concurrent misses share one in-flight load.
// - Every invalidation bumps the event's generation. A load that started before
//   an invalidation still answers its own callers but is not stored, so a slow
//   load can never put pre-write data back into the cache.

type Entry<T> = { value: T; expiresAt: number };

export type Cache<T> = {
  getOrLoad(key: string): Promise<T | null>;
  invalidate(key: string): void;
  clear(): void;
};

export function createCache<T extends { ttlMs: number }>(
  load: (key: string) => Promise<T | null>,
  clock: () => number = () => performance.now(),
): Cache<T> {
  const entries = new Map<string, Entry<T>>();
  const inFlight = new Map<string, { generation: number; promise: Promise<T | null> }>();
  const generations = new Map<string, number>();
  const generationOf = (key: string) => generations.get(key) ?? 0;

  return {
    async getOrLoad(key) {
      const entry = entries.get(key);
      if (entry && clock() < entry.expiresAt) return entry.value;

      const generation = generationOf(key);
      const running = inFlight.get(key);
      // Only share a load that started after the latest invalidation.
      if (running && running.generation === generation) return running.promise;

      const promise = load(key)
        .then((value) => {
          if (value && generationOf(key) === generation) {
            entries.set(key, { value, expiresAt: clock() + value.ttlMs });
          }
          return value;
        })
        .finally(() => {
          if (inFlight.get(key)?.promise === promise) inFlight.delete(key);
        });
      inFlight.set(key, { generation, promise });
      return promise;
    },

    invalidate(key) {
      generations.set(key, generationOf(key) + 1);
      entries.delete(key);
    },

    clear() {
      for (const key of new Set([...entries.keys(), ...inFlight.keys()])) this.invalidate(key);
    },
  };
}
