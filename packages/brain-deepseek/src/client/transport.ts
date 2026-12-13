import type { Page, BrowserContext } from 'playwright';
import type { ModelKey } from './models.js';
import { completionFragments, createAccumulator, accumulate, type StreamAccumulator } from './sse.js';
import { fetchPowChallenge, solvePow, encodePowHeader } from '../pow/solver.js';
import { UpstreamError, RateLimitError, isRateLimitText } from '../errors.js';

export interface SendMessageParams {
  chatSessionId: string;
  parentMessageId: string | null;
  message: string;
  model: ModelKey;
  thinkingEnabled: boolean;
  onChunk?: (kind: 'reasoning' | 'content', text: string) => void;
}

/**
 * DeepSeek's API authenticates via `Authorization: Bearer <userToken.value>`;
 * cookies alone are not accepted ("Missing Token"). The stored userToken is
 * the localStorage JSON wrapper `{"value":"...","__version":"0"}`.
 */
export function authorizationFromUserToken(userToken: string): string {
  try {
    const parsed = JSON.parse(userToken) as { value?: unknown };
    if (parsed && typeof parsed.value === 'string' && parsed.value.length > 0) {
      return `Bearer ${parsed.value}`;
    }
  } catch {
    // raw token, not a JSON wrapper
  }
  return `Bearer ${userToken}`;
}

export interface SendMessageResult {
  accumulator: StreamAccumulator;
  rawSse: string;
}

export function checkCompletionResponse(body: string): void {
  if (!body.trimStart().startsWith('{')) return;
  let result;
  try { result = JSON.parse(body); } catch { return; }
  if (result?.code === 40303 || result?.msg === 'CHALLENGE_REQUIRED') {
    throw new UpstreamError(403, 'DeepSeek requires human verification. Run pnpm brain:verify, send a short message in Chrome and complete verification, then retry.');
  }
  if (result?.code) {
    throw new UpstreamError(200, `DeepSeek rejected the request (${result.code}): ${String(result.msg ?? 'unknown error').slice(0, 180)}`);
  }
}

const clientVersions = new WeakMap<Page, string>();

export interface BrainTransport {
  createSession(): Promise<{ chatSessionId: string }>;
  sendMessage(params: SendMessageParams): Promise<SendMessageResult>;
}

export class PlaywrightTransport implements BrainTransport {
  constructor(
    private readonly page: Page,
    private readonly authorization?: string,
  ) {}

  async createSession(): Promise<{ chatSessionId: string }> {
    const payload = await this.page.evaluate(
      async ({ auth }) => {
        const res = await fetch('/api/v0/chat_session/create', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
          body: JSON.stringify({ agent: 'chat' }),
        });
        const text = await res.text();
        let parsed: {
          data?: { biz_data?: { chat_session_id?: string; chat_session?: { id?: string } } };
        } | null = null;
        try {
          parsed = JSON.parse(text) as {
            data?: { biz_data?: { chat_session_id?: string; chat_session?: { id?: string } } };
          };
        } catch {
          // non-JSON body (e.g. Cloudflare challenge)
        }
        const sessionId =
          parsed?.data?.biz_data?.chat_session_id ?? parsed?.data?.biz_data?.chat_session?.id ?? null;
        return { status: res.status, sessionId, body: text.slice(0, 300) };
      },
      { auth: this.authorization ?? null },
    );
    if (!payload.sessionId) {
      throw new UpstreamError(
        payload.status,
        `failed to create chat session (HTTP ${payload.status}): ${payload.body}`,
      );
    }
    return { chatSessionId: payload.sessionId };
  }

  async sendMessage(params: SendMessageParams): Promise<SendMessageResult> {
    const challenge = await fetchPowChallenge(this.page, '/api/v0/chat/completion', this.authorization);
    const solution = await solvePow(challenge);
    const powHeader = encodePowHeader(solution);

    const raw = await this.page.evaluate(
      async ({ body, pow, auth, version }) => {
        const res = await fetch('/api/v0/chat/completion', {
          method: 'POST',
          signal: AbortSignal.timeout(180000),
          headers: {
            'x-client-version': version,
            'x-client-platform': 'web',
            'content-type': 'application/json',
            'x-ds-pow-response': pow,
            ...(auth ? { authorization: auth } : {}),
          },
          body: JSON.stringify(body),
        });
        if (res.status === 429 || res.status === 503) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '0');
          return { status: res.status, retryAfter, body: await res.text() };
        }
        if (!res.ok || !res.body) {
          return { status: res.status, retryAfter: 0, body: await res.text() };
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let all = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          all += decoder.decode(value, { stream: true });
        }
        return { status: res.status, retryAfter: 0, body: all };
      },
      {
        body: {
          prompt: params.message,
          parent_message_id: params.parentMessageId,
          chat_session_id: params.chatSessionId,
          thinking_enabled: params.thinkingEnabled,
          ref_file_ids: [],
          model_mode: params.model === 'deepseek-v4-pro' ? 'expert' : 'default',
        },
        pow: powHeader,
        version: clientVersions.get(this.page) ?? '2.10.2',
        auth: this.authorization ?? null,
      },
    );

    if (raw.status === 429 || raw.status === 503) {
      throw new RateLimitError(
        `chat/completion rate limited (${raw.status}): ${raw.body.slice(0, 200)}`,
        Number.isFinite(raw.retryAfter) && raw.retryAfter > 0 ? raw.retryAfter * 1000 : null,
      );
    }
    if (raw.status !== 200) {
      throw new UpstreamError(raw.status, `chat/completion failed: ${raw.body.slice(0, 300)}`);
    }
    checkCompletionResponse(raw.body);
    if (!raw.body.includes('data:') && isRateLimitText(raw.body)) {
      throw new RateLimitError(`chat/completion rate limited: ${raw.body.slice(0, 200)}`);
    }

    const accumulator = createAccumulator();
    for (const fragment of completionFragments(raw.body)) {
      accumulate(accumulator, fragment);
      if (fragment.text && fragment.kind !== 'meta' && params.onChunk) {
        params.onChunk(fragment.kind, fragment.text);
      }
    }
    return { accumulator, rawSse: raw.body };
  }
}

export async function newAuthedPage(context: BrowserContext, userToken: string, cookies: { name: string; value: string; domain?: string; path?: string }[]): Promise<Page> {
  await context.addCookies(
    cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain ?? '.deepseek.com',
      path: c.path ?? '/',
    })),
  );
  const page = await context.newPage();
  page.on('request', request => {
    if (!request.url().startsWith('https://chat.deepseek.com/api/')) return;
    const version = request.headers()['x-client-version'];
    if (version && /^\d+\.\d+\.\d+$/.test(version)) clientVersions.set(page, version);
  });
  await page.addInitScript((token) => {
    if (location.origin === 'https://chat.deepseek.com') window.localStorage.setItem('userToken', token);
  }, userToken);
  await page.goto('https://chat.deepseek.com', { waitUntil: 'domcontentloaded', timeout: 45_000 });
  return page;
}
