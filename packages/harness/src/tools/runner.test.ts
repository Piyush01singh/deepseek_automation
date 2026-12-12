import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_BINARIES, pruneOutput, runCommand, splitCommand, stripAnsi, CommandNotAllowedError } from './runner.js';

describe('splitCommand', () => {
  it('splits on whitespace and keeps quoted args', () => {
    expect(splitCommand('pnpm add "framer motion"')).toEqual(['pnpm', 'add', 'framer motion']);
    expect(splitCommand("git commit -m 'my message'")).toEqual(['git', 'commit', '-m', 'my message']);
  });
});

describe('stripAnsi', () => {
  it('removes ANSI escape sequences', () => {
    expect(stripAnsi('\u001B[31merror\u001B[0m plain')).toBe('error plain');
  });
});

describe('pruneOutput', () => {
  it('keeps first 20 and last 60 lines with a trimmed marker', () => {
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i}`);
    const pruned = pruneOutput(lines.join('\n'));
    const outLines = pruned.split('\n');
    expect(outLines.length).toBe(20 + 1 + 60);
    expect(outLines[0]).toBe('line 0');
    expect(outLines[20]).toMatch(/\[\d+ lines trimmed\]/);
    expect(outLines.at(-1)).toBe('line 119');
  });

  it('leaves short output untouched', () => {
    expect(pruneOutput('short')).toBe('short');
  });
});

describe('runCommand', () => {
  it('runs an allowlisted command in the workspace', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-'));
    const result = await runCommand('git --version', { cwd: dir });
    expect(result.ok).toBe(true);
    expect(result.stdout).toMatch(/git version/);
  });

  it('rejects non-allowlisted binaries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-'));
    await expect(runCommand('curl http://evil.example', { cwd: dir })).rejects.toThrow(CommandNotAllowedError);
    await expect(runCommand('rm -rf /', { cwd: dir })).rejects.toThrow(CommandNotAllowedError);
  });

  it('captures failing exit codes with output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-'));
    const result = await runCommand('git status --porcelain --bogus-flag-xyz', { cwd: dir });
    expect(result.ok).toBe(false);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.length + result.stdout.length).toBeGreaterThan(0);
  }, 30_000);

  it('allows custom allowlists for tests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-'));
    const result = await runCommand('node -e "console.log(1+1)"', {
      cwd: dir,
      allowedBinaries: ['node'],
    });
    expect(result.stdout.trim()).toBe('2');
  });

  it('allowlist contains the spec-required binaries', () => {
    expect([...ALLOWED_BINARIES]).toEqual(['pnpm', 'npm', 'npx', 'tsc', 'eslint', 'vite', 'next', 'git']);
  });
});
