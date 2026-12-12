import { describe, expect, it } from 'vitest';
import { computeErrorHash, extractReferencedPaths, LoopBreaker, normalizeErrorText } from './loop-breaker.js';
import type { VerificationResult } from '../verifier/verifier.js';

function fakeVerification(pageError: string): VerificationResult {
  return {
    passed: false,
    tsc: null,
    build: null,
    serverUrl: 'http://127.0.0.1:5300',
    browserAvailable: true,
    audits: [
      {
        viewport: { name: 'desktop', width: 1280, height: 800 },
        url: 'http://127.0.0.1:5300',
        consoleErrors: [],
        pageErrors: [{ kind: 'pageerror', detail: pageError }],
        networkErrors: [],
        layoutIssues: [],
        ariaSnapshot: '',
      },
    ],
    report: 'report',
  };
}

describe('normalizeErrorText', () => {
  it('is insensitive to line order, whitespace, and volatile values', () => {
    const a = normalizeErrorText('Error at src/app.ts:12:5\n  boom   happened\nhttp://localhost:5173/x');
    const b = normalizeErrorText('  boom happened\nhttp://127.0.0.1:9999/y\nError at src/app.ts:99:1');
    expect(a).toBe(b);
  });
});

describe('computeErrorHash', () => {
  it('is stable for the same failure and changes when the failure changes', () => {
    const base = computeErrorHash(fakeVerification('ReferenceError: x is not defined'), '');
    expect(computeErrorHash(fakeVerification('ReferenceError: x is not defined'), '')).toBe(base);
    expect(computeErrorHash(fakeVerification('TypeError: y is not a function'), '')).not.toBe(base);
  });

  it('changes when the last diff changes', () => {
    const base = computeErrorHash(fakeVerification('same error'), 'write src/App.tsx');
    expect(computeErrorHash(fakeVerification('same error'), 'patch src/App.tsx')).not.toBe(base);
  });
});

describe('LoopBreaker', () => {
  it('flags a repeated hash and resets cleanly', () => {
    const breaker = new LoopBreaker();
    expect(breaker.record('aaa')).toBe('ok');
    expect(breaker.record('bbb')).toBe('ok');
    expect(breaker.record('bbb')).toBe('repeat');
    breaker.reset();
    expect(breaker.record('bbb')).toBe('ok');
  });
});

describe('extractReferencedPaths', () => {
  it('extracts project file paths from error text without duplicates', () => {
    const paths = extractReferencedPaths(
      'at src/components/Hero.tsx:14:1 and src/App.tsx, also src/components/Hero.tsx again and node_modules/react/index.js',
    );
    expect(paths).toContain('src/components/Hero.tsx');
    expect(paths).toContain('src/App.tsx');
    expect(paths.filter((p) => p === 'src/components/Hero.tsx')).toHaveLength(1);
  });
});
