import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrainHttpServer, ensureApiKey, flattenContent, type ChatCompletionRequest } from './http.js';

function fakeClient(content = 'generated site code') {
  return {
    createFreshSession: async () => ({ chatSessionId: 's1', parentMessageId: null }),
    continueSession: (id: string, p: string) => ({ chatSessionId: id, parentMessageId: p }),
    turn: async () => ({
      chatSessionId: 's1',
      parentMessageId: 'm1',
      content,
      reasoning: '',
      promptTokens: 5,
      outputTokens: 9,
      model: 'deepseek-v4-flash' as const,
      thinkingEnabled: false,
    }),
  };
}

let stop: (() => Promise<void>) | null = null;

afterEach(async () => {
  await stop?.();
  stop = null;
});

describe('brain http server', () => {
  it('serves health without auth', async () => {
    const { start, stop: s } = createBrainHttpServer({
      apiKeyFile: join(mkdtempSync(join(tmpdir(), 'srv-')), '.api-key'),
      client: fakeClient(),
      port: 0,
    });
    stop = s;
    const { port, apiKey } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
    expect(apiKey).toMatch(/^dsa-/);
  });

  it('requires bearer auth on chat completions', async () => {
    const { start, stop: s } = createBrainHttpServer({
      apiKeyFile: join(mkdtempSync(join(tmpdir(), 'srv-')), '.api-key'),
      client: fakeClient(),
      port: 0,
    });
    stop = s;
    const { port, apiKey } = await start();
    const bad = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] } satisfies ChatCompletionRequest),
    });
    expect(bad.status).toBe(401);
    const good = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'make a site' }], model: 'deepseek-v4-pro' }),
    });
    expect(good.status).toBe(200);
    const body = (await good.json()) as { choices: Array<{ message: { content: string } }>; model: string };
    expect(body.choices[0]?.message.content).toBe('generated site code');
    expect(body.model).toBe('deepseek-v4-pro');
  });

  it('supports SSE streaming mode', async () => {
    const { start, stop: s } = createBrainHttpServer({
      apiKeyFile: join(mkdtempSync(join(tmpdir(), 'srv-')), '.api-key'),
      client: fakeClient('streamed'),
      port: 0,
    });
    stop = s;
    const { port, apiKey } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }], stream: true }),
    });
    const text = await res.text();
    expect(text).toContain('data: [DONE]');
    expect(text).toContain('streamed');
  });

  it('rejects invalid JSON and empty messages', async () => {
    const { start, stop: s } = createBrainHttpServer({
      apiKeyFile: join(mkdtempSync(join(tmpdir(), 'srv-')), '.api-key'),
      client: fakeClient(),
      port: 0,
    });
    stop = s;
    const { port, apiKey } = await start();
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
    const badJson = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers, body: '{nope' });
    expect(badJson.status).toBe(400);
    const empty = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: [] }),
    });
    expect(empty.status).toBe(400);
  });

  it('returns 404 for unknown routes', async () => {
    const { start, stop: s } = createBrainHttpServer({
      apiKeyFile: join(mkdtempSync(join(tmpdir(), 'srv-')), '.api-key'),
      client: fakeClient(),
      port: 0,
    });
    stop = s;
    const { port } = await start();
    const res = await fetch(`http://127.0.0.1:${port}/nope`);
    expect(res.status).toBe(404);
  });
});

describe('ensureApiKey', () => {
  it('creates a 0600 key file once and reuses it', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'key-')), '.api-key');
    const key1 = ensureApiKey(path);
    const key2 = ensureApiKey(path);
    expect(key1).toBe(key2);
    expect(key1).toMatch(/^dsa-/);
    // POSIX-only guarantee: the key file is never world/group readable.
    if (process.platform !== 'win32') {
      expect((statMode(path) & 0o777) === 0o600).toBe(true);
    }
  });
});

function statMode(path: string): number {
  return statSync(path).mode;
}

describe('flattenContent', () => {
  it('handles string and multimodal content', () => {
    expect(flattenContent('plain')).toBe('plain');
    expect(flattenContent([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('ab');
    expect(flattenContent(undefined)).toBe('');
  });
});
