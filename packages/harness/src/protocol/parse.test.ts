import { describe, expect, it } from 'vitest';
import { parseModelResponse, parsePatchInner, stripMarkdownFences, hasPhaseComplete } from './parse.js';

describe('parseModelResponse', () => {
  it('parses write_file blocks with raw multi-line content', () => {
    const raw = [
      'Here are the files:',
      '<write_file path="src/components/Hero.tsx">',
      'export function Hero() {',
      '  return <section className="hero">Hi</section>;',
      '}',
      '</write_file>',
    ].join('\n');
    const result = parseModelResponse(raw);
    expect(result.warnings).toEqual([]);
    expect(result.actions).toHaveLength(1);
    const action = result.actions[0];
    expect(action).toMatchObject({ kind: 'write_file', path: 'src/components/Hero.tsx' });
    if (action?.kind === 'write_file') {
      expect(action.content).toContain('export function Hero()');
      expect(action.content).not.toContain('</write_file>');
    }
  });

  it('strips outer markdown fences around XML blocks', () => {
    const raw = '```xml\n<write_file path="a.ts">\nconst x = 1;\n</write_file>\n```';
    const result = parseModelResponse(raw);
    expect(result.actions[0]).toMatchObject({ kind: 'write_file', path: 'a.ts' });
  });

  it('salvages a truncated trailing write_file', () => {
    const raw = '<write_file path="src/App.tsx">\nexport default function App() {\n  return <div>partial';
    const result = parseModelResponse(raw);
    expect(result.salvagedTruncatedWrite).toBe(true);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ kind: 'write_file', path: 'src/App.tsx' });
  });

  it('parses patch_file with SEARCH/REPLACE hunks', () => {
    const raw = [
      '<patch_file path="src/App.tsx">',
      '<<<<<<< SEARCH',
      'const old = 1;',
      '=======',
      'const neu = 2;',
      '>>>>>>> REPLACE',
      '</patch_file>',
    ].join('\n');
    const result = parseModelResponse(raw);
    const action = result.actions[0];
    expect(action?.kind).toBe('patch_file');
    if (action?.kind === 'patch_file') {
      expect(action.hunks).toEqual([{ search: 'const old = 1;', replace: 'const neu = 2;' }]);
    }
  });

  it('parses self-closing delete, run_cmd, and phase_complete', () => {
    const raw = [
      '<delete_file path="src/unused.ts" />',
      '<run_cmd cmd="pnpm add framer-motion" />',
      '<phase_complete summary="built the hero section" />',
    ].join('\n');
    const result = parseModelResponse(raw);
    expect(result.actions).toEqual([
      { kind: 'delete_file', path: 'src/unused.ts' },
      { kind: 'run_cmd', cmd: 'pnpm add framer-motion' },
      { kind: 'phase_complete', summary: 'built the hero section' },
    ]);
  });

  it('handles mixed action streams in order', () => {
    const raw = [
      '<write_file path="a.ts">\nA\n</write_file>',
      '<run_cmd cmd="tsc --noEmit" />',
      '<write_file path="b.ts">\nB\n</write_file>',
      '<phase_complete summary="done">',
      'all files written',
      '</phase_complete>',
    ].join('\n');
    const result = parseModelResponse(raw);
    expect(result.actions.map((a) => a.kind)).toEqual(['write_file', 'run_cmd', 'write_file', 'phase_complete']);
    const phase = result.actions[3];
    if (phase?.kind === 'phase_complete') expect(phase.summary).toBe('all files written');
  });

  it('warns on unclosed non-trailing tags and missing attributes', () => {
    const raw = '<write_file>\nno path\n</write_file>\n<patch_file path="x.ts">\nstuff';
    const result = parseModelResponse(raw);
    expect(result.actions.some((a) => a.kind === 'patch_file')).toBe(false);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
  });
});

describe('parsePatchInner', () => {
  it('supports multiple hunks in one patch block', () => {
    const inner = [
      '<<<<<<< SEARCH\none\n=======\nONE\n>>>>>>> REPLACE',
      '<<<<<<< SEARCH\ntwo\n=======\nTWO\n>>>>>>> REPLACE',
    ].join('\n');
    expect(parsePatchInner(inner)).toEqual([
      { search: 'one', replace: 'ONE' },
      { search: 'two', replace: 'TWO' },
    ]);
  });
});

describe('stripMarkdownFences', () => {
  it('unwraps fenced content and keeps plain text intact', () => {
    expect(stripMarkdownFences('```\nhello\n```')).toBe('hello');
    expect(stripMarkdownFences('plain text')).toBe('plain text');
  });
});

describe('hasPhaseComplete', () => {
  it('detects phase completion markers', () => {
    expect(hasPhaseComplete('<phase_complete summary="x" />')).toBe(true);
    expect(hasPhaseComplete('<write_file path="a">\nz\n</write_file>')).toBe(false);
  });
});
