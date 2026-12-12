import { describe, expect, it, vi } from 'vitest';
import { DeepSeekBrainClient } from './client.js';
import type { BrainTransport, SendMessageParams, SendMessageResult } from './transport.js';
import { createAccumulator } from './sse.js';
import { loadBrainConfig } from '../config.js';

function sse(fragments: string[], messageId = 'm-1'): string {
  const lines = fragments.map((f) => `data: ${f}`);
  lines.push(`data: ${JSON.stringify({ message_id: messageId })}`);
  return `${lines.join('\n')}\n`;
}

function makeTransport(overrides: Partial<BrainTransport> = {}): BrainTransport {
  return {
    createSession: async () => ({ chatSessionId: 'sess-1' }),
    sendMessage: async (params: SendMessageParams): Promise<SendMessageResult> => {
      const accumulator = createAccumulator();
      accumulator.content = 'RESULT:' + params.message;
      accumulator.reasoning = 'thinking...';
      accumulator.messageId = 'msg-2';
      return { accumulator, rawSse: sse([]) };
    },
    ...overrides,
  };
}

const CONFIG = loadBrainConfig({ dataDir: '/tmp/dsa-test', jitterEnabled: false, maxRetries: 1 });

describe('DeepSeekBrainClient', () => {
  it('creates fresh sessions with null parent', async () => {
    const client = new DeepSeekBrainClient({ config: CONFIG, transport: makeTransport() });
    const session = await client.createFreshSession();
    expect(session).toEqual({ chatSessionId: 'sess-1', parentMessageId: null });
  });

  it('continues sessions with explicit parent id', () => {
    const client = new DeepSeekBrainClient({ config: CONFIG, transport: makeTransport() });
    expect(client.continueSession('s1', 'p1')).toEqual({ chatSessionId: 's1', parentMessageId: 'p1' });
  });

  it('runs turns and returns normalized results with token counts', async () => {
    const client = new DeepSeekBrainClient({ config: CONFIG, transport: makeTransport() });
    const session = await client.createFreshSession();
    const result = await client.turn(session, 'build me a hero', { model: 'deepseek-v4-pro', thinkingEnabled: true });
    expect(result.content).toBe('RESULT:build me a hero');
    expect(result.reasoning).toBe('thinking...');
    expect(result.parentMessageId).toBe('msg-2');
    expect(result.model).toBe('deepseek-v4-pro');
    expect(result.thinkingEnabled).toBe(true);
    expect(result.promptTokens).toBeGreaterThan(0);
    expect(result.outputTokens).toBeGreaterThan(0);
  });

  it('streams chunks to onChunk callback', async () => {
    const transport = makeTransport({
      sendMessage: async (params) => {
        params.onChunk?.('reasoning', 'step ');
        params.onChunk?.('content', 'hello ');
        params.onChunk?.('content', 'world');
        const accumulator = createAccumulator();
        accumulator.content = 'hello world';
        accumulator.reasoning = 'step ';
        accumulator.messageId = 'm1';
        return { accumulator, rawSse: '' };
      },
    });
    const client = new DeepSeekBrainClient({ config: CONFIG, transport });
    const chunks: string[] = [];
    const session = await client.createFreshSession();
    await client.turn(session, 'hi', { onChunk: (kind, text) => chunks.push(`${kind}:${text}`) });
    expect(chunks).toEqual(['reasoning:step ', 'content:hello ', 'content:world']);
  });

  it('rejects prompts over the token budget', async () => {
    const client = new DeepSeekBrainClient({
      config: { ...CONFIG, maxContextTokens: 1 },
      transport: makeTransport(),
    });
    const session = await client.createFreshSession();
    await expect(client.turn(session, 'this is definitely more than one token')).rejects.toThrow(/budget/i);
  });

  it('serializes concurrent turns per account (no parent collisions)', async () => {
    const inFlight: number[] = [];
    let maxConcurrent = 0;
    const transport = makeTransport({
      sendMessage: async () => {
        inFlight.push(1);
        maxConcurrent = Math.max(maxConcurrent, inFlight.length);
        await new Promise((r) => setTimeout(r, 10));
        inFlight.pop();
        const accumulator = createAccumulator();
        accumulator.messageId = 'm';
        accumulator.content = 'ok';
        return { accumulator, rawSse: '' };
      },
    });
    const client = new DeepSeekBrainClient({ config: CONFIG, transport });
    const session = await client.createFreshSession();
    await Promise.all([client.turn(session, 'a'), client.turn(session, 'b'), client.turn(session, 'c')]);
    expect(maxConcurrent).toBe(1);
  });

  it('retries rate-limited turns and succeeds on second attempt', async () => {
    let attempts = 0;
    const transport = makeTransport({
      sendMessage: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw Object.assign(new Error('Server busy'), { status: 503, retryAfterMs: 1 });
        }
        const accumulator = createAccumulator();
        accumulator.messageId = 'm';
        accumulator.content = 'recovered';
        return { accumulator, rawSse: '' };
      },
    });
    const client = new DeepSeekBrainClient({
      config: { ...CONFIG, jitterEnabled: false },
      transport,
      jitter: { enabled: false },
    });
    const session = await client.createFreshSession();
    const result = await client.turn(session, 'go');
    expect(result.content).toBe('recovered');
    expect(attempts).toBe(2);
  });

  it('fails fast with missing message id', async () => {
    const transport = makeTransport({
      sendMessage: async () => ({ accumulator: createAccumulator(), rawSse: '' }),
    });
    const client = new DeepSeekBrainClient({ config: { ...CONFIG, maxRetries: 0 }, transport });
    const session = await client.createFreshSession();
    await expect(client.turn(session, 'x')).rejects.toThrow(/message id/i);
  });

  it('maps unknown model strings to flash', async () => {
    const spy = vi.fn(async (_params: SendMessageParams) => {
      const accumulator = createAccumulator();
      accumulator.messageId = 'm';
      accumulator.content = 'ok';
      return { accumulator, rawSse: '' };
    });
    const transport = makeTransport({ sendMessage: spy });
    const client = new DeepSeekBrainClient({ config: CONFIG, transport });
    const session = await client.createFreshSession();
    await client.turn(session, 'x', { model: 'gpt-4o' });
    expect(spy.mock.calls[0]?.[0]?.model).toBe('deepseek-v4-flash');
  });
});
