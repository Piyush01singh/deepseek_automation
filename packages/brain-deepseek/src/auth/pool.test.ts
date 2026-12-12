import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountPool, DEFAULT_COOLDOWN_MS } from './pool.js';
import type { AuthSnapshot } from './store.js';

function snapshot(token: string): AuthSnapshot {
  return { userToken: token, cookies: [{ name: 'ds_session_id', value: `s-${token}` }], savedAt: Date.now() };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('AccountPool', () => {
  it('round-robins across accounts', () => {
    const pool = new AccountPool();
    pool.register('a', snapshot('t1'));
    pool.register('b', snapshot('t2'));
    expect(pool.pick()?.label).toBe('a');
    expect(pool.pick()?.label).toBe('b');
    expect(pool.pick()?.label).toBe('a');
  });

  it('cooldowns rate-limited accounts and recovers after expiry', () => {
    vi.useFakeTimers();
    const pool = new AccountPool();
    pool.register('a', snapshot('t1'));
    pool.register('b', snapshot('t2'));
    expect(pool.handleFailure('a', 'Server busy', 429)).toBe(true);
    expect(pool.pick()?.label).toBe('b');
    expect(pool.pick()?.label).toBe('b');
    vi.advanceTimersByTime(DEFAULT_COOLDOWN_MS + 1);
    expect(pool.pick()?.label).toBe('a');
  });

  it('returns null when every account is cooling down', () => {
    const pool = new AccountPool();
    pool.register('a', snapshot('t1'));
    pool.markRateLimited('a');
    expect(pool.pick()).toBeNull();
  });

  it('loads accounts from disk and skips invalid files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pool-'));
    writeFileSync(join(dir, 'acct-a.json'), JSON.stringify(snapshot('tok-a')));
    writeFileSync(join(dir, 'acct-b.json'), 'not json');
    const pool = new AccountPool(dir);
    expect(pool.size).toBe(1);
    expect(pool.pick()?.label).toBe('acct-a');
  });

  it('respects retryAfterMs when provided', () => {
    const pool = new AccountPool(undefined, 60_000);
    pool.register('a', snapshot('t1'));
    pool.markRateLimited('a', 5_000);
    expect(pool.available()).toHaveLength(0);
  });
});
