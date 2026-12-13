import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Workspace, WorkspaceError } from './workspace.js';

let root: string;
let ws: Workspace;
const tempDirs: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ws-'));
  tempDirs.push(root);
  ws = new Workspace(root);
  ws.ensure();
});

afterEach(() => {
  for (const dir of tempDirs.pop() ? [] : []) void dir;
  rmSync(root, { recursive: true, force: true });
});

describe('Workspace path confinement', () => {
  it('keeps generated edits out of repository metadata', () => {
    expect(() => ws.writeFile('.git/config', 'unexpected')).toThrow(WorkspaceError);
  });
  it('writes and reads files inside the root', () => {
    ws.writeFile('src/components/Hero.tsx', 'export const Hero = () => null;\n');
    expect(ws.fileExists('src/components/Hero.tsx')).toBe(true);
    expect(ws.readFile('src/components/Hero.tsx')).toContain('Hero');
  });

  it('rejects .. escapes', () => {
    expect(() => ws.resolveSafely('../outside.ts')).toThrow(WorkspaceError);
    expect(() => ws.resolveSafely('src/../../../etc/passwd')).toThrow(WorkspaceError);
  });

  it('rejects absolute paths outside the root', () => {
    expect(() => ws.resolveSafely('/etc/passwd')).toThrow(WorkspaceError);
  });

  it('allows absolute paths inside the root', () => {
    const absolute = join(root, 'inside.ts');
    expect(ws.resolveSafely(absolute)).toBe(absolute);
  });

  it('rejects symlink escapes', () => {
    const outside = mkdtempSync(join(tmpdir(), 'outside-'));
    const secret = join(outside, 'secret.txt');
    writeFileSync(secret, 'top secret');
    try {
      symlinkSync(secret, join(root, 'link.ts'));
      expect(() => ws.resolveSafely('link.ts')).toThrow(WorkspaceError);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('allows nested writes through new directories', () => {
    ws.writeFile('a/b/c/deep.ts', 'deep');
    expect(ws.fileExists('a/b/c/deep.ts')).toBe(true);
  });
});

describe('Workspace patches and deletes', () => {
  it('applies SEARCH/REPLACE patches to workspace files', () => {
    ws.writeFile('src/App.tsx', 'export default function App() {\n  return <div>old</div>;\n}\n');
    const result = ws.applyPatch('src/App.tsx', [{ search: '<div>old</div>', replace: '<div>new</div>' }]);
    expect(result.ok).toBe(true);
    expect(ws.readFile('src/App.tsx')).toContain('<div>new</div>');
  });

  it('deletes files and errors on missing ones', () => {
    ws.writeFile('src/unused.ts', 'x');
    ws.deleteFile('src/unused.ts');
    expect(ws.fileExists('src/unused.ts')).toBe(false);
    expect(() => ws.deleteFile('src/ghost.ts')).toThrow(WorkspaceError);
  });

  it('errors reading missing files', () => {
    expect(() => ws.readFile('nope.ts')).toThrow(WorkspaceError);
  });

  it('renders a compact tree excluding node_modules and .git', () => {
    ws.writeFile('src/App.tsx', 'x');
    mkdirSync(join(root, 'node_modules/pkg'), { recursive: true });
    mkdirSync(join(root, '.git/objects'), { recursive: true });
    const tree = ws.tree();
    expect(tree).toContain('src/App.tsx');
    expect(tree).not.toContain('node_modules');
    expect(tree).not.toContain('.git');
  });
});
