import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CheckpointManager } from './checkpoint.js';

let root: string;
let manager: CheckpointManager;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ckpt-'));
  manager = new CheckpointManager(root);
});

describe('CheckpointManager', () => {
  it('initializes a repo and creates baseline checkpoints', async () => {
    writeFileSync(join(root, 'index.html'), '<h1>v1</h1>');
    const hash1 = await manager.checkpoint('before BUILD turn 1');
    expect(hash1).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(join(root, 'index.html'), '<h1>v2</h1>');
    const hash2 = await manager.checkpoint('before BUILD turn 2');
    expect(hash2).not.toBe(hash1);
  });

  it('lists checkpoints with messages', async () => {
    writeFileSync(join(root, 'a.txt'), '1');
    await manager.checkpoint('before BUILD turn 1');
    writeFileSync(join(root, 'a.txt'), '2');
    await manager.checkpoint('before BUILD turn 2');
    const checkpoints = await manager.listCheckpoints();
    expect(checkpoints.length).toBe(2);
    expect(checkpoints[0]?.message).toContain('before BUILD turn 2');
    expect(checkpoints[1]?.message).toContain('before BUILD turn 1');
  });

  it('rolls back to a previous checkpoint', async () => {
    writeFileSync(join(root, 'site.html'), '<p>v1</p>');
    const hash1 = await manager.checkpoint('clean state');
    writeFileSync(join(root, 'site.html'), '<p>v2 broken</p>');
    writeFileSync(join(root, 'extra.html'), '<p>extra</p>');
    await manager.checkpoint('broken state');
    await manager.rollbackTo(hash1);
    const { readFileSync, existsSync } = await import('node:fs');
    expect(readFileSync(join(root, 'site.html'), 'utf8')).toContain('v1');
    expect(existsSync(join(root, 'extra.html'))).toBe(false);
  });

  it('rejects invalid and unknown hashes', async () => {
    await expect(manager.rollbackTo('rm -rf /')).rejects.toThrow(/invalid commit hash/);
    await expect(manager.rollbackTo('deadbeefdeadbeef')).rejects.toThrow(/unknown commit/);
  });

  it('returns head hash when there is nothing new to commit', async () => {
    writeFileSync(join(root, 'x.txt'), 'x');
    const hash1 = await manager.checkpoint('first');
    const hash2 = await manager.checkpoint('nothing changed');
    expect(hash2).toBe(hash1);
  });
});
