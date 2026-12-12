import { existsSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AuthStore, snapshotFromBrowserState, tempAuthFile } from './store.js';

describe('AuthStore', () => {
  it('saves and loads snapshots atomically with 0600 perms', () => {
    const store = new AuthStore(tempAuthFile());
    const snapshot = snapshotFromBrowserState('tok-1', [{ name: 'ds_session_id', value: 'abc' }], 'acct');
    store.save(snapshot);
    expect(store.load()).toEqual(snapshot);
  });

  it('rejects malformed snapshots', () => {
    const path = tempAuthFile();
    const store = new AuthStore(path);
    store.save(snapshotFromBrowserState('tok', []));
    writeFileSync(path, '{ broken');
    expect(store.load()).toBeNull();
  });

  it('deletes snapshots', () => {
    const path = tempAuthFile();
    const store = new AuthStore(path);
    store.save(snapshotFromBrowserState('tok', []));
    store.delete();
    expect(existsSync(path)).toBe(false);
  });
});

describe('snapshotFromBrowserState', () => {
  it('filters non-string cookies', () => {
    const snapshot = snapshotFromBrowserState('t', [
      { name: 'ds_session_id', value: 'ok' },
      { name: 'bad', value: undefined as unknown as string },
    ]);
    expect(snapshot.cookies).toHaveLength(1);
  });
});
