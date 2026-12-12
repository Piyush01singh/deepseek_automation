import type { Page } from 'playwright';
import { PowUpstreamError } from '../errors.js';

export interface PowChallenge {
  algorithm: string;
  challenge: string;
  salt: string;
  difficulty: number;
  expire_at?: number;
  signature?: string;
  target_path?: string;
}

export interface PowSolution {
  algorithm: string;
  challenge: string;
  salt: string;
  answer: string;
  signature?: string;
  target_path?: string;
}

const POW_ENDPOINT = '/api/v0/chat/create_pow_challenge';

export async function fetchPowChallenge(page: Page, targetPath: string): Promise<PowChallenge> {
  const payload = await page.evaluate(async (path) => {
    const res = await fetch('/api/v0/chat/create_pow_challenge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target_problem: path }),
    });
    const json = (await res.json().catch(() => null)) as { data?: { biz_data?: object } } | null;
    if (!res.ok || !json?.data?.biz_data) {
      return { ok: false as const, status: res.status, body: JSON.stringify(json ?? {}).slice(0, 500) };
    }
    return { ok: true as const, challenge: json.data.biz_data };
  }, targetPath);

  if (!payload.ok) {
    throw new PowUpstreamError(`PoW challenge request failed (${payload.status}): ${payload.body}`);
  }
  const challenge = payload.challenge as Partial<PowChallenge>;
  if (typeof challenge.difficulty !== 'number' || typeof challenge.challenge !== 'string') {
    throw new PowUpstreamError('PoW challenge response missing required fields');
  }
  return {
    algorithm: challenge.algorithm ?? 'DeepSeekHashV1',
    challenge: challenge.challenge,
    salt: challenge.salt ?? '',
    difficulty: challenge.difficulty,
    ...(challenge.signature ? { signature: challenge.signature } : {}),
    ...(challenge.target_path ? { target_path: challenge.target_path } : {}),
  };
}

const DEFAULT_WORKER_JS = `
(() => {
  window.__dsaSolvePow = async (challenge) => {
    const load = async () => {
      try { return window.DeepSeekHashV1 ? window.DeepSeekHashV1 : null; } catch { return null; }
    };
    let solver = await load();
    if (!solver) {
      await new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/gh/DeepSeek-llm/hash-v1@main/index.js';
        s.onload = resolve; s.onerror = resolve;
        document.head.appendChild(s);
      });
      solver = await load();
    }
    if (!solver) throw new Error('DeepSeekHashV1 worker unavailable');
    return await solver(challenge);
  };
})();
`;

export async function solvePow(
  page: Page,
  challenge: PowChallenge,
  workerOverrideJs?: string | null,
): Promise<PowSolution> {
  try {
    await page.evaluate(workerOverrideJs ?? DEFAULT_WORKER_JS);
    const answer = await page.evaluate(async (c) => {
      const solve = (window as unknown as { __dsaSolvePow?: (c: unknown) => Promise<string> }).__dsaSolvePow;
      if (!solve) throw new Error('solver not installed');
      return await solve(c);
    }, challenge);
    if (typeof answer !== 'string' || answer.length === 0) {
      throw new PowUpstreamError('PoW solver returned an empty answer');
    }
    return {
      algorithm: challenge.algorithm,
      challenge: challenge.challenge,
      salt: challenge.salt,
      answer,
      ...(challenge.signature ? { signature: challenge.signature } : {}),
      ...(challenge.target_path ? { target_path: challenge.target_path } : {}),
    };
  } catch (error) {
    if (error instanceof PowUpstreamError) throw error;
    throw new PowUpstreamError('failed to solve PoW challenge', { cause: error });
  }
}

export function encodePowHeader(solution: PowSolution): string {
  return JSON.stringify({
    algorithm: solution.algorithm,
    challenge: solution.challenge,
    salt: solution.salt,
    answer: solution.answer,
    ...(solution.signature ? { signature: solution.signature } : {}),
    ...(solution.target_path ? { target_path: solution.target_path } : {}),
  });
}
