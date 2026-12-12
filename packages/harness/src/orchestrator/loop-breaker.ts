import { createHash } from 'node:crypto';
import type { VerificationResult } from '../verifier/verifier.js';

export type LoopBreakerVerdict = 'ok' | 'repeat';

export function normalizeErrorText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/0x[0-9a-fA-F]+/g, '<addr>')
    .replace(/\d+:\d+/g, '<line:col>')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort()
    .join('\n');
}

export function computeErrorHash(verification: VerificationResult, lastDiff: string): string {
  const parts: string[] = [];
  if (verification.tsc && !verification.tsc.ok) parts.push('tsc: ' + verification.tsc.stderr);
  if (verification.build && !verification.build.ok) parts.push('build: ' + verification.build.stderr);
  for (const audit of verification.audits) {
    for (const e of audit.pageErrors) parts.push(`pageerror[${audit.viewport.name}]: ${e.detail}`);
    for (const e of audit.consoleErrors) parts.push(`console[${audit.viewport.name}]: ${e.detail}`);
    for (const e of audit.networkErrors) parts.push(`network[${audit.viewport.name}]: ${e.detail}`);
    for (const i of audit.layoutIssues) parts.push(`layout[${audit.viewport.name}]: ${i.kind} ${i.detail}`);
  }
  if (parts.length === 0) parts.push('verification-failed-without-details');
  return createHash('sha256').update(normalizeErrorText(parts.join('\n')) + '\n--diff--\n' + normalizeErrorText(lastDiff)).digest('hex');
}

export class LoopBreaker {
  private lastHash: string | null = null;

  constructor(private readonly repeatThreshold = 1) {}

  record(hash: string): LoopBreakerVerdict {
    const verdict = this.lastHash === hash ? 'repeat' : 'ok';
    this.lastHash = hash;
    return verdict;
  }

  reset(): void {
    this.lastHash = null;
  }

  get lastSeen(): string | null {
    return this.lastHash;
  }
}

export function extractReferencedPaths(text: string): string[] {
  const pattern = /(?:src|app|components|pages|lib|styles|public)[A-Za-z0-9_/.-]+\.(?:tsx?|jsx?|css|html|json)/g;
  const matches = text.match(pattern) ?? [];
  return Array.from(new Set(matches.map((match) => match.replace(/[.,)]+$/, '')))).slice(0, 8);
}
