import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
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
  answer: number;
  signature?: string;
  target_path?: string;
}

const POW_ENDPOINT = '/api/v0/chat/create_pow_challenge';

/**
 * The vendored `sha3_wasm_bg.wasm` next to this file, byte-for-byte from
 * https://fe-static.deepseek.com/chat/static/sha3_wasm_bg.7b9ca65ddd.wasm
 * (via https://github.com/qidu/libpow, sha256
 * b3fca8cc072c1defbd60c02266a8e48bd307a1804aaff4314900aea720e72f7d).
 * It has zero WASM imports, so it instantiates identically in Node and the browser.
 */
const WASM_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sha3_wasm_bg.wasm');

interface DeepSeekWasmExports extends Record<string, unknown> {
  memory: WebAssembly.Memory;
  wasm_deepseek_hash_v1: (retptr: number, msgPtr: number, msgLen: number) => void;
  wasm_solve: (
    retptr: number,
    challengePtr: number,
    challengeLen: number,
    prefixPtr: number,
    prefixLen: number,
    difficulty: number,
  ) => void;
  __wbindgen_add_to_stack_pointer: (delta: number) => number;
  __wbindgen_export_0: (size: number, align: number) => number;
  __wbindgen_export_2: (ptr: number, size: number, align: number) => void;
}

interface BoundSolver {
  hash(message: string): string;
  solveRaw(challenge: string, prefix: string, difficulty: number): { status: number; answer: number };
}

const REQUIRED_EXPORTS: ReadonlyArray<[keyof DeepSeekWasmExports, string]> = [
  ['memory', 'linear memory'],
  ['wasm_deepseek_hash_v1', 'the DeepSeekHashV1 hash primitive'],
  ['wasm_solve', 'the nonce search'],
  ['__wbindgen_add_to_stack_pointer', 'wasm-bindgen scratch-space helper'],
  ['__wbindgen_export_0', 'wasm-bindgen allocator (malloc)'],
  ['__wbindgen_export_2', 'wasm-bindgen deallocator (free)'],
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bindExports(instance: WebAssembly.Instance): BoundSolver {
  const exports = instance.exports as unknown as DeepSeekWasmExports;
  const missing = REQUIRED_EXPORTS.filter(([name]) => !(name in exports)).map(
    ([name, what]) => `${name} (${what})`,
  );
  if (missing.length > 0) {
    throw new PowUpstreamError(
      `PoW WASM module is missing expected export(s): ${missing.join(', ')}. ` +
        'DeepSeek likely shipped a new sha3_wasm_bg.wasm build — re-vendor the module against it.',
    );
  }

  const { memory, wasm_deepseek_hash_v1: hashFn, wasm_solve: solveFn } = exports;
  const malloc = exports.__wbindgen_export_0;
  const free = exports.__wbindgen_export_2;
  const addToStackPointer = exports.__wbindgen_add_to_stack_pointer;

  /**
   * Copies `s` into WASM linear memory and returns `[ptr, len]`.
   * The Uint8Array view is created *after* malloc because malloc can grow
   * memory, which detaches `memory.buffer`. Ownership of the bytes passes
   * to the WASM — callers must not free them (the module frees strings itself).
   */
  function passString(s: string): [number, number] {
    const bytes = textEncoder.encode(s);
    const ptr = malloc(bytes.length, 1) >>> 0;
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
  }

  /** DeepSeekHashV1 over `message`, as the 64-hex-character string the wasm emits. */
  function hash(message: string): string {
    const [msgPtr, msgLen] = passString(message);
    const retptr = addToStackPointer(-16);
    let outPtr: number | undefined;
    let outLen: number | undefined;
    try {
      hashFn(retptr, msgPtr, msgLen);
      const view = new DataView(memory.buffer);
      outPtr = view.getInt32(retptr, true);
      outLen = view.getInt32(retptr + 4, true);
      return textDecoder.decode(new Uint8Array(memory.buffer, outPtr, outLen));
    } finally {
      addToStackPointer(16);
      // The hash's return value is a caller-owned Vec<u8>; the string above is
      // already copied out, so it is safe (and required) to release here.
      if (outPtr !== undefined && outLen !== undefined) free(outPtr, outLen, 1);
    }
  }

  /** Runs the nonce search, returning the raw `{status, answer}` out-params. */
  function solveRaw(challenge: string, prefix: string, difficulty: number): { status: number; answer: number } {
    const [challengePtr, challengeLen] = passString(challenge);
    const [prefixPtr, prefixLen] = passString(prefix);
    const retptr = addToStackPointer(-16);
    try {
      solveFn(retptr, challengePtr, challengeLen, prefixPtr, prefixLen, difficulty);
      const view = new DataView(memory.buffer);
      return { status: view.getInt32(retptr, true), answer: view.getFloat64(retptr + 8, true) };
    } finally {
      // Only the scratch area is released. The two strings are owned by the
      // WASM, which frees them itself — freeing them here double-frees and
      // traps the next wasm_solve call.
      addToStackPointer(16);
    }
  }

  return { hash, solveRaw };
}

let solverPromise: Promise<BoundSolver> | null = null;

function loadSolver(): Promise<BoundSolver> {
  solverPromise ??= readFile(WASM_PATH)
    .then((bytes) => WebAssembly.instantiate(bytes, {}))
    .then(({ instance }) => bindExports(instance))
    .catch((error: unknown) => {
      solverPromise = null;
      throw error instanceof PowUpstreamError
        ? error
        : new PowUpstreamError('failed to load the PoW WASM module', { cause: error });
    });
  return solverPromise;
}

export async function fetchPowChallenge(page: Page, targetPath: string, authorization?: string): Promise<PowChallenge> {
  const payload = await page.evaluate(
    async ({ path, auth }) => {
      const res = await fetch('/api/v0/chat/create_pow_challenge', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
        body: JSON.stringify({ target_path: path }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { biz_data?: object | { challenge?: object } };
      } | null;
      if (!res.ok || !json?.data?.biz_data) {
        return { ok: false as const, status: res.status, body: JSON.stringify(json ?? {}).slice(0, 500) };
      }
      // The challenge may be nested under biz_data.challenge or be biz_data itself.
      const biz = json.data.biz_data as { challenge?: object };
      const challenge = (biz.challenge && typeof biz.challenge === 'object' ? biz.challenge : biz) as object;
      return { ok: true as const, challenge };
    },
    { path: targetPath, auth: authorization ?? null },
  );

  if (!payload.ok) {
    throw new PowUpstreamError(`PoW challenge request failed (${payload.status}): ${payload.body}`);
  }
  const challenge = payload.challenge as Partial<PowChallenge>;
  if (
    typeof challenge.difficulty !== 'number' ||
    typeof challenge.challenge !== 'string' ||
    typeof challenge.salt !== 'string' ||
    typeof challenge.expire_at !== 'number'
  ) {
    throw new PowUpstreamError('PoW challenge response missing required fields');
  }
  return {
    algorithm: challenge.algorithm ?? 'DeepSeekHashV1',
    challenge: challenge.challenge,
    salt: challenge.salt,
    difficulty: challenge.difficulty,
    expire_at: challenge.expire_at,
    ...(challenge.signature ? { signature: challenge.signature } : {}),
    ...(challenge.target_path ? { target_path: challenge.target_path } : {}),
  };
}

/**
 * Solves a DeepSeekHashV1 challenge natively in Node using the vendored
 * `sha3_wasm_bg.wasm` module. The issuer hashes `prefix + nonce` where
 * `prefix = `${salt}_${expire_at}_``, so the search walks every integer in
 * `[0, difficulty)` — ~difficulty/2 hashes on average at ~0.19µs each, i.e.
 * ~14ms average at DeepSeek's default difficulty of 144000.
 */
export async function solvePow(challenge: PowChallenge): Promise<PowSolution> {
  if (challenge.algorithm !== 'DeepSeekHashV1') {
    throw new PowUpstreamError(`unsupported PoW algorithm "${challenge.algorithm}"`);
  }
  if (typeof challenge.expire_at !== 'number' || !Number.isFinite(challenge.expire_at)) {
    throw new PowUpstreamError('PoW challenge is missing a numeric `expire_at` (epoch milliseconds)');
  }
  if (typeof challenge.salt !== 'string' || challenge.salt.length === 0) {
    throw new PowUpstreamError('PoW challenge is missing a non-empty `salt`');
  }
  const prefix = `${challenge.salt}_${challenge.expire_at}_`;

  const solver = await loadSolver();
  const { status, answer } = solver.solveRaw(challenge.challenge, prefix, challenge.difficulty);
  if (status === 0) {
    throw new PowUpstreamError(
      `failed to solve PoW challenge: no nonce in [0, ${challenge.difficulty}) reproduces the ` +
        'challenge hash — the challenge, salt, expire_at, or difficulty does not match what the issuer used',
    );
  }
  if (solver.hash(`${prefix}${answer}`) !== challenge.challenge) {
    throw new PowUpstreamError('failed to solve PoW challenge: solved answer does not verify against the challenge');
  }
  return {
    algorithm: challenge.algorithm,
    challenge: challenge.challenge,
    salt: challenge.salt,
    answer,
    ...(challenge.signature ? { signature: challenge.signature } : {}),
    ...(challenge.target_path ? { target_path: challenge.target_path } : {}),
  };
}

/**
 * Encodes the `x-ds-pow-response` header value DeepSeek expects: **base64 of
 * the JSON answer payload** (not plain JSON).
 */
export function encodePowHeader(solution: PowSolution): string {
  const payload = {
    algorithm: solution.algorithm,
    challenge: solution.challenge,
    salt: solution.salt,
    answer: solution.answer,
    ...(solution.signature ? { signature: solution.signature } : {}),
    ...(solution.target_path ? { target_path: solution.target_path } : {}),
  };
  let binary = '';
  for (const byte of textEncoder.encode(JSON.stringify(payload))) {
    binary += String.fromCharCode(byte);
  }
  return Buffer.from(binary, 'binary').toString('base64');
}
