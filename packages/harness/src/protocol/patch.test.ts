import { describe, expect, it } from 'vitest';
import { applySearchReplace, diffStats } from './patch.js';

describe('applySearchReplace', () => {
  it('applies an exact match', () => {
    const result = applySearchReplace('const a = 1;\nconst b = 2;\n', [{ search: 'const b = 2;', replace: 'const b = 3;' }]);
    expect(result.ok).toBe(true);
    expect(result.content).toBe('const a = 1;\nconst b = 3;\n');
    expect(result.appliedHunks).toBe(1);
  });

  it('applies fuzzy whitespace-tolerant matches', () => {
    const content = 'function  render() {\n    return   <div/>;\n}';
    const result = applySearchReplace(content, [
      { search: 'function render() {\n  return <div/>;\n}', replace: 'function render() {\n  return null;\n}' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.content).toContain('return null;');
  });

  it('uses anchor matching when lines drift heavily', () => {
    const content = ['export default function Page() {', '  // lots of drifted comments !!!', '  // more drift ~~', '  return null;', '}'].join('\n');
    const result = applySearchReplace(content, [
      {
        search: ['export default function Page() {', '  return <div>old</div>;', '  /* junk */', '}'].join('\n'),
        replace: ['export default function Page() {', '  return <div>new</div>;', '}'].join('\n'),
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.content).toContain('<div>new</div>');
    expect(result.content).not.toContain('drifted comments');
  });

  it('reports failures when nothing matches', () => {
    const result = applySearchReplace('nothing here', [{ search: 'absent block', replace: 'x' }]);
    expect(result.ok).toBe(false);
    expect(result.failures[0]?.reason).toMatch(/not found/i);
    expect(result.content).toBe('nothing here');
  });

  it('applies multiple hunks sequentially', () => {
    const result = applySearchReplace('a\nb\nc\n', [
      { search: 'a', replace: 'A' },
      { search: 'c', replace: 'C' },
    ]);
    expect(result.content).toBe('A\nb\nC\n');
    expect(result.appliedHunks).toBe(2);
  });
});

describe('diffStats', () => {
  it('counts added and removed lines', () => {
    expect(diffStats('a\nb\nc', 'a\nx\ny\nc')).toEqual({ added: 2, removed: 1 });
  });
});
