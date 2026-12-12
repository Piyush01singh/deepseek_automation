import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { isModelKey, toModelKey, type ModelKey } from '../client/models.js';
import type { BrainClient, BrainSession } from '../client/client.js';

export interface ChatCompletionRequest {
  model?: string;
  messages?: Array<{ role: string; content: unknown }>;
  stream?: boolean;
  thinking_enabled?: boolean;
}

export function ensureApiKey(filePath: string): string {
  if (existsSync(filePath)) {
    try {
      const key = readFileSync(filePath, 'utf8').trim();
      if (key.length >= 16) return key;
    } catch {
      // regenerate below
    }
  }
  const key = `dsa-${randomBytes(24).toString('hex')}`;
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${key}\n`, { mode: 0o600 });
  chmodSync(filePath, 0o600);
  return key;
}

export function flattenContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : ''))
      .join('');
  }
  return '';
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

export interface HttpServerOptions {
  host?: string;
  port?: number;
  apiKeyFile: string;
  client: Pick<BrainClient, 'createFreshSession' | 'continueSession' | 'turn'>;
}

export function createBrainHttpServer(options: HttpServerOptions): { server: Server; start: () => Promise<{ port: number; apiKey: string }>; stop: () => Promise<void> } {
  const apiKey = ensureApiKey(options.apiKeyFile);
  const server = createServer((req, res) => {
    void handle(req, res, options, apiKey).catch(() => sendJson(res, 500, { error: 'internal error' }));
  });
  return {
    server,
    start: () =>
      new Promise((resolveStart, reject) => {
        server.once('error', reject);
        server.listen(options.port ?? 8787, options.host ?? '127.0.0.1', () => {
          const address = server.address() as AddressInfo;
          resolveStart({ port: address.port, apiKey });
        });
      }),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function authorized(req: IncomingMessage, apiKey: string): boolean {
  const header = req.headers['authorization'] ?? '';
  return header === `Bearer ${apiKey}`;
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  options: HttpServerOptions,
  apiKey: string,
): Promise<void> {
  const url = (req.url ?? '').split('?')[0];
  if (req.method === 'GET' && url === '/health') {
    sendJson(res, 200, { ok: true, service: 'brain-deepseek' });
    return;
  }
  if (req.method === 'POST' && (url === '/v1/chat/completions' || url === '/v1/responses')) {
    if (!authorized(req, apiKey)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    let parsed: ChatCompletionRequest;
    try {
      parsed = JSON.parse(await readBody(req)) as ChatCompletionRequest;
    } catch {
      sendJson(res, 400, { error: 'invalid JSON body' });
      return;
    }
    const model = toModelKey(parsed.model);
    const message = flattenContent(parsed.messages?.at(-1)?.content);
    if (message.length === 0) {
      sendJson(res, 400, { error: 'message content is required' });
      return;
    }
    try {
      const session: BrainSession = await options.client.createFreshSession();
      const result = await options.client.turn(session, message, {
        model,
        thinkingEnabled: parsed.thinking_enabled ?? false,
      });
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-dsa', choices: [{ delta: { content: result.content }, index: 0 }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      sendJson(res, 200, {
        id: 'chatcmpl-dsa',
        object: 'chat.completion',
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: result.content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: result.promptTokens, completion_tokens: result.outputTokens, total_tokens: result.promptTokens + result.outputTokens },
      });
      return;
    } catch (error) {
      sendJson(res, 502, { error: error instanceof Error ? error.message : 'brain failure' });
      return;
    }
  }
  sendJson(res, 404, { error: 'not found' });
}

export function normalizeRequestedModel(value: string | undefined): ModelKey {
  return value && isModelKey(value) ? value : 'deepseek-v4-flash';
}
