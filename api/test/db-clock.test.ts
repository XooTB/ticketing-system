import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Business time comes only from Postgres now(). This test fails if app-clock
// calls appear in api/src outside the two allowed files.
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const ALLOWED: Record<string, RegExp[]> = {
  'lib/jwt.ts': [/Date\.now\(/], // token iat/exp is auth, not a business rule
  'lib/cache.ts': [/performance\.now\(/], // measuring durations only
};
const BANNED = [/Date\.now\(/, /new Date\(\s*\)/, /performance\.now\(/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });
}

describe('DB clock guard', () => {
  it('finds no app-clock calls in api/src outside lib/jwt.ts and lib/cache.ts', () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = path.relative(SRC, file).split(path.sep).join('/');
      const allowed = ALLOWED[rel] ?? [];
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const re of BANNED) {
            if (re.test(line) && !allowed.some((a) => a.source === re.source)) {
              offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
            }
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  it('would catch a banned call (self-check of the patterns)', () => {
    expect(BANNED.some((re) => re.test('const t = Date.now();'))).toBe(true);
    expect(BANNED.some((re) => re.test('const t = new Date();'))).toBe(true);
    expect(BANNED.some((re) => re.test('new Date(row.created_at)'))).toBe(false);
  });
});
