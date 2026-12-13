import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPowChallenge, encodePowHeader, solvePow, type PowChallenge } from './solver.js';
import type { Page } from 'playwright';

/**
 * Known-answer vectors captured live from chat.deepseek.com and cross-checked
 * against the `x-ds-pow-response` header a real browser client sent on an
 * accepted (HTTP 200) chat/completion request. Exercising them against the
 * vendored `sha3_wasm_bg.wasm` proves the whole ABI bridge (string passing,
 * retptr layout, free semantics) without any network access.
 */
const KNOWN_VECTORS: ReadonlyArray<{
  targetPath: string;
  challenge: string;
  salt: string;
  expire_at: number;
  difficulty: number;
  answer: number;
}> = [
  {
    targetPath: '/api/v0/chat/completion',
    challenge: '0758468698a51f743ed2b20955b814e646c1676b9a2c71d83f5c256cdabacf4f',
    salt: '6e57c84af19979788e44',
    expire_at: 1788969010439,
    difficulty: 144000,
    answer: 98797,
  },
  {
    targetPath: '/api/v0/file/upload_file',
    challenge: '37bc8f993832fdd21b27cae76513b40068fa2e35c82ea24d8858329c5d707f72',
    salt: 'b4a6124d53ed34c4401c',
    expire_at: 1788969010602,
    difficulty: 144000,
    answer: 61041,
  },
];

describe('solvePow (vendored sha3_wasm_bg.wasm)', () => {
  for (const vector of KNOWN_VECTORS) {
    it(`solves the captured ${vector.targetPath} challenge to nonce ${vector.answer}`, async () => {
      const challenge: PowChallenge = {
        algorithm: 'DeepSeekHashV1',
        challenge: vector.challenge,
        salt: vector.salt,
        difficulty: vector.difficulty,
        expire_at: vector.expire_at,
        target_path: vector.targetPath,
      };
      const solution = await solvePow(challenge);
      expect(solution.answer).toBe(vector.answer);
    }, 30_000);
  }

  it('rejects an unknown algorithm', async () => {
    await expect(
      solvePow({
        algorithm: 'DeepSeekHashV2',
        challenge: 'ff'.repeat(32),
        salt: 'salt',
        difficulty: 1000,
        expire_at: 1,
      }),
    ).rejects.toThrow(/unsupported PoW algorithm/);
  });

  it('rejects a challenge missing expire_at', async () => {
    await expect(
      solvePow({
        algorithm: 'DeepSeekHashV1',
        challenge: 'ff'.repeat(32),
        salt: 'salt',
        difficulty: 1000,
      }),
    ).rejects.toThrow(/expire_at/);
  });

  it('rejects an empty salt', async () => {
    await expect(
      solvePow({
        algorithm: 'DeepSeekHashV1',
        challenge: 'ff'.repeat(32),
        salt: '',
        difficulty: 1000,
        expire_at: 1,
      }),
    ).rejects.toThrow(/salt/);
  });
});

describe('encodePowHeader', () => {
  it('produces the base64-encoded JSON payload DeepSeek expects', () => {
    const header = encodePowHeader({
      algorithm: 'DeepSeekHashV1',
      challenge: 'ab'.repeat(32),
      salt: 'salt',
      answer: 42,
      signature: 'sig',
      target_path: '/api/v0/chat/completion',
    });
    expect(header).toBe(
      Buffer.from(
        JSON.stringify({
          algorithm: 'DeepSeekHashV1',
          challenge: 'ab'.repeat(32),
          salt: 'salt',
          answer: 42,
          signature: 'sig',
          target_path: '/api/v0/chat/completion',
        }),
      ).toString('base64'),
    );
    // Round-trip: the decoded payload must carry the numeric answer.
    const decoded = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as {
      answer: number;
      signature: string;
    };
    expect(decoded.answer).toBe(42);
    expect(decoded.signature).toBe('sig');
  });
});

describe('fetchPowChallenge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const validChallenge = {
    algorithm: 'DeepSeekHashV1',
    challenge: 'c'.repeat(64),
    salt: 's',
    difficulty: 144000,
    expire_at: 1788969010439,
    target_path: '/api/v0/chat/completion',
  };

  function pageReturning(json: unknown, ok = true, status = 200) {
    // Run the real evaluate callback against a stubbed global fetch so the
    // biz_data unwrap logic is actually exercised.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const page = {
      evaluate: (fn: (args: unknown) => unknown, args: unknown) => Promise.resolve(fn(args)),
    } as unknown as Page;
    return page;
  }

  it('unwraps a challenge nested under biz_data.challenge', async () => {
    const page = pageReturning({ code: 0, data: { biz_data: { challenge: validChallenge } } });
    const result = await fetchPowChallenge(page, '/api/v0/chat/completion', 'Bearer x');
    expect(result.challenge).toBe(validChallenge.challenge);
    expect(result.expire_at).toBe(1788969010439);
    expect(result.target_path).toBe('/api/v0/chat/completion');
  });

  it('accepts a challenge that is biz_data itself', async () => {
    const page = pageReturning({ code: 0, data: { biz_data: validChallenge } });
    const result = await fetchPowChallenge(page, '/api/v0/chat/completion');
    expect(result.salt).toBe('s');
    expect(result.difficulty).toBe(144000);
  });

  it('sends the authorization header when provided', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 0, data: { biz_data: validChallenge } }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const page = {
      evaluate: (fn: (args: unknown) => unknown, args: unknown) => Promise.resolve(fn(args)),
    } as unknown as Page;
    await fetchPowChallenge(page, '/api/v0/chat/completion', 'Bearer tok');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v0/chat/create_pow_challenge');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init.body))).toEqual({ target_path: '/api/v0/chat/completion' });
  });

  it('throws PowUpstreamError when the request fails', async () => {
    const page = pageReturning({ msg: 'unauthorized' }, false, 401);
    await expect(fetchPowChallenge(page, '/api/v0/chat/completion')).rejects.toThrow(
      /PoW challenge request failed \(401\)/,
    );
  });

  it('throws PowUpstreamError when required fields are missing', async () => {
    const { expire_at: _omitted, ...incomplete } = validChallenge;
    const page = pageReturning({ code: 0, data: { biz_data: incomplete } });
    await expect(fetchPowChallenge(page, '/api/v0/chat/completion')).rejects.toThrow(
      /missing required fields/,
    );
  });
});
