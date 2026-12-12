import { execa } from 'execa';

export class CommandNotAllowedError extends Error {
  constructor(cmd: string, binary: string) {
    super(`command not allowed: "${cmd}" (binary "${binary}" is not in the allowlist)`);
    this.name = 'CommandNotAllowedError';
  }
}

export class CommandTimeoutError extends Error {
  constructor(cmd: string, timeoutMs: number) {
    super(`command timed out after ${timeoutMs}ms: ${cmd}`);
    this.name = 'CommandTimeoutError';
  }
}

export const ALLOWED_BINARIES = ['pnpm', 'npm', 'npx', 'tsc', 'eslint', 'vite', 'next', 'git'] as const;
export const DEFAULT_TIMEOUT_MS = 90_000;

const ANSI_PATTERN = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

export function pruneOutput(text: string, head = 20, tail = 60): string {
  const clean = stripAnsi(text);
  if (clean.length === 0) return '';
  const lines = clean.split('\n');
  if (lines.length <= head + tail + 1) return clean;
  const omitted = lines.length - head - tail;
  return [...lines.slice(0, head), `... [${omitted} lines trimmed] ...`, ...lines.slice(-tail)].join('\n');
}

export function splitCommand(cmd: string): string[] {
  const tokens: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(cmd.trim())) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return tokens;
}

export interface RunResult {
  cmd: string;
  exitCode: number | null;
  ok: boolean;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface RunnerOptions {
  cwd: string;
  timeoutMs?: number;
  allowedBinaries?: readonly string[];
  env?: Record<string, string>;
}

export async function runCommand(cmd: string, options: RunnerOptions): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allowed = options.allowedBinaries ?? ALLOWED_BINARIES;
  const tokens = splitCommand(cmd);
  const binary = tokens[0];
  if (!binary || tokens.length === 0) {
    throw new CommandNotAllowedError(cmd, '<empty>');
  }
  if (!(allowed as readonly string[]).includes(binary)) {
    throw new CommandNotAllowedError(cmd, binary);
  }
  const started = Date.now();
  try {
    const result = await execa(binary, tokens.slice(1), {
      cwd: options.cwd,
      timeout: timeoutMs,
      reject: false,
      shell: false,
      env: options.env,
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      cmd,
      exitCode: result.exitCode ?? null,
      ok: result.exitCode === 0,
      timedOut: result.timedOut,
      stdout: pruneOutput(result.stdout),
      stderr: pruneOutput(result.stderr),
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out|ETIMEDOUT/i.test(message)) {
      throw new CommandTimeoutError(cmd, timeoutMs);
    }
    throw error;
  }
}
