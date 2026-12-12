import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type Db } from './client.js';
import {
  createProject,
  createRun,
  createTurn,
  createVerification,
  getLatestRunForProject,
  getProject,
  listProjects,
  listTurnsForRun,
  listVerificationsForRun,
  updateProject,
  updateRun,
} from './repo.js';

let db: Db;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shared-db-'));
  db = openDatabase({ path: join(dir, 'test.sqlite') });
});

afterEach(() => {
  closeDatabase(db);
});

describe('repo', () => {
  it('creates and lists projects', () => {
    const p = createProject(db, { name: 'demo', prompt: 'a site', template: 'static-html', workspacePath: '/tmp/w' });
    expect(p.status).toBe('creating');
    expect(getProject(db, p.id)?.name).toBe('demo');
    expect(listProjects(db)).toHaveLength(1);
    const updated = updateProject(db, p.id, { status: 'ready', activePhase: 'VERIFY' });
    expect(updated?.status).toBe('ready');
    expect(updated?.activePhase).toBe('VERIFY');
  });

  it('manages runs, turns, and verifications', () => {
    const p = createProject(db, { name: 'x', prompt: 'p', template: 't', workspacePath: '/w' });
    const run = createRun(db, p.id);
    updateRun(db, run.id, { status: 'running', startedAt: Date.now(), currentPhase: 'PLAN' });
    expect(getLatestRunForProject(db, p.id)?.status).toBe('running');

    const turn = createTurn(db, { runId: run.id, phase: 'PLAN', model: 'deepseek-v4-pro', thinkingEnabled: 1 });
    expect(listTurnsForRun(db, run.id)).toHaveLength(1);
    expect(turn.thinkingEnabled).toBe(1);

    const v = createVerification(db, { runId: run.id, passed: true, tscOutput: 'ok' });
    expect(listVerificationsForRun(db, run.id)).toHaveLength(1);
    expect(v.passed).toBe(true);
  });
});
