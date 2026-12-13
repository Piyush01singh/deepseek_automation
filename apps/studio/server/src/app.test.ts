import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type SseEvent } from '@deepseek-automation/shared';
import type { OrchestratorResult } from '@deepseek-automation/harness';
import { EventBus } from './bus.js';
import { ProjectRunner, type RunPipelineFn } from './runner.js';
import { PreviewManager } from './preview.js';
import { createStudioApp } from './app.js';

function fakePipeline(events: SseEvent[], result?: Partial<OrchestratorResult>): RunPipelineFn {
  return async (args) => {
    for (const event of events) args.onEvent(event);
    return {
      ok: true,
      status: 'completed',
      workspacePath: args.outDir,
      planPath: null,
      verification: null,
      healLoops: 0,
      checkpoints: [],
      error: null,
      ...result,
    };
  };
}

function phaseEvent(type: SseEvent['type'], phase: 'PLAN' | 'BUILD'): SseEvent {
  return { runId: 'r1', ts: new Date().toISOString(), type, phase } as SseEvent;
}

async function readSseChunk(response: Response, timeoutMs = 5000): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value);
    if (text.includes('phase_finished')) break;
  }
  await reader.cancel().catch(() => undefined);
  return text;
}

describe('studio app', () => {
  let dbPath: string;
  let workspacesDir: string;
  let tempRoot: string;
  const closeFns: Array<() => void> = [];

  function makeApp(pipeline: RunPipelineFn) {
    const db = openDatabase({ path: dbPath });
    const bus = new EventBus();
    const runner = new ProjectRunner({ db, bus, runPipeline: pipeline });
    const app = createStudioApp({
      db,
      bus,
      runner,
      previews: new PreviewManager(),
      workspacesDir,
      editFile: async ({ content, instruction }) => content + instruction,
      ask: async message => 'Answer to ' + message,
      editFiles: async ({ files }) => files.map(file => file.content.toUpperCase()),
      brainStatus: () => ({ authed: true, message: 'session ok', dataDir: workspacesDir }),
      brainLogin: async () => ({ ok: true, message: 'logged in' }),
    });
    closeFns.push((): void => closeDatabase(db));
    return app;
  }

  it('edits a standalone attachment and rejects binary input', async () => {
    const app = makeApp(fakePipeline([]));
    const send = (content: string) => app.request('/api/file/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'new.txt', content, instruction: ' world' }),
    });
    expect((await send('a\0b')).status).toBe(400);
    expect(await (await send('hello')).json()).toEqual({ content: 'hello world' });
  });

  beforeAll(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'studio-'));
    dbPath = join(tempRoot, 'studio.sqlite');
    workspacesDir = join(tempRoot, 'workspaces');
    mkdirSync(workspacesDir, { recursive: true });
  });

  afterAll(() => {
    // Close every database handle opened across tests, not just the last one.
    for (const close of closeFns) close();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('validates project creation input', async () => {
    const app = makeApp(fakePipeline([]));
    const missing = await app.request('/api/projects', { method: 'POST', body: JSON.stringify({}) });
    expect(missing.status).toBe(400);
    const badTemplate = await app.request('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'x', template: 'nope' }),
    });
    expect(badTemplate.status).toBe(400);
  });

  it('answers questions and edits multiple files without starting projects', async () => {
    const app = makeApp(fakePipeline([]));
    const send = (path: string, data: unknown) => app.request(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const before = await (await app.request('/api/projects')).text();
    expect(await (await send('/api/chat', { message: 'What is AI?' })).json()).toEqual({ answer: 'Answer to What is AI?' });
    expect((await send('/api/chat', { message: '  ' })).status).toBe(400);
    const files = [{ name: 'first.txt', content: 'one' }, { name: 'second.txt', content: 'two' }];
    expect(await (await send('/api/files/edit', { files, instruction: 'uppercase' })).json()).toEqual({ contents: ['ONE', 'TWO'] });
    expect((await send('/api/files/edit', { files: [null], instruction: 'uppercase' })).status).toBe(400);
    expect(await (await app.request('/api/projects')).text()).toBe(before);
  });

  it('returns empty history when the workspace is not initialized', async () => {
    const app = makeApp(fakePipeline([]));
    const created = await app.request('/api/projects', { method: 'POST', body: JSON.stringify({ prompt: 'fresh' }) });
    const { project } = await created.json() as { project: { id: string } };
    const res = await app.request('/api/projects/' + project.id + '/checkpoints');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkpoints: [] });
  });

  it('creates a project, runs the pipeline, and streams events', async () => {
    const app = makeApp(fakePipeline([phaseEvent('phase_started', 'PLAN'), phaseEvent('phase_finished', 'PLAN')]));
    const created = await app.request('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'a tea shop landing page', template: 'static-html' }),
    });
    expect(created.status).toBe(201);
    const { project } = (await created.json()) as { project: { id: string } };
    expect(project.id).toBeTruthy();

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));

    const listed = await app.request('/api/projects');
    const { projects } = (await listed.json()) as { projects: Array<{ id: string; status: string }> };
    expect(projects.some((p) => p.id === project.id)).toBe(true);

    const detail = await app.request(`/api/projects/${project.id}`);
    const detailBody = (await detail.json()) as { project: { status: string } };
    expect(['ready', 'building']).toContain(detailBody.project.status);

    const stream = await app.request(`/api/projects/${project.id}/stream`);
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const text = await readSseChunk(stream);
    expect(text).toContain('phase_started');
    expect(text).toContain('phase_finished');
  });

  it('supports intervene and brain endpoints', async () => {
    const app = makeApp(fakePipeline([phaseEvent('phase_started', 'BUILD')]));
    const created = await app.request('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'portfolio site', template: 'static-html' }),
    });
    const { project } = (await created.json()) as { project: { id: string } };
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));

    const intervene = await app.request(`/api/projects/${project.id}/intervene`, {
      method: 'POST',
      body: JSON.stringify({ message: 'make the hero blue' }),
    });
    expect(intervene.status).toBe(200);

    const status = await app.request('/api/brain/status');
    const statusBody = (await status.json()) as { authed: boolean };
    expect(statusBody.authed).toBe(true);

    const login = await app.request('/api/brain/login', { method: 'POST' });
    expect((await login.json() as { ok: boolean }).ok).toBe(true);

    const missing = await app.request('/api/projects/does-not-exist');
    expect(missing.status).toBe(404);
  });
});
