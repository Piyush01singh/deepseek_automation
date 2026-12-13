import { existsSync, mkdirSync, readdirSync, realpathSync, readFileSync, rmSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { applySearchReplace, type PatchResult } from '../protocol/patch.js';

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

export class Workspace {
  constructor(readonly root: string) {
    this.root = resolve(root);
  }

  exists(): boolean {
    return existsSync(this.root);
  }

  ensure(): void {
    mkdirSync(this.root, { recursive: true });
  }

  resolveSafely(relativePath: string): string {
    if (relativePath.includes('\0')) throw new WorkspaceError(`illegal path: ${relativePath}`);
    const candidate = isAbsolute(relativePath) ? resolve(relativePath) : resolve(this.root, relativePath);
    const rootWithSep = this.root.endsWith(sep) ? this.root : this.root + sep;
    if (candidate !== this.root && !candidate.startsWith(rootWithSep)) {
      throw new WorkspaceError(`path escapes workspace root: ${relativePath}`);
    }
    const rel = relative(this.root, candidate);
    if (rel.split(sep).some(part => part.toLowerCase() === '.git')) {
      throw new WorkspaceError('Cannot edit Git metadata');
    }
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new WorkspaceError(`path escapes workspace root: ${relativePath}`);
    }
    this.assertNoSymlinkEscape(candidate);
    return candidate;
  }

  private assertNoSymlinkEscape(candidate: string): void {
    let current = candidate;
    const rootReal = this.safeRealpath(this.root);
    while (current !== this.root && current !== dirname(current)) {
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        const target = this.safeRealpath(current);
        if (!existsSync(current) || (target !== rootReal && !target.startsWith(rootReal + sep))) {
          throw new WorkspaceError(`symlink escape detected: ${current} -> ${target}`);
        }
      }
      current = dirname(current);
    }
    if (existsSync(candidate)) {
      const real = this.safeRealpath(candidate);
      if (real !== rootReal && !real.startsWith(rootReal + sep)) {
        throw new WorkspaceError(`symlink escape detected: ${candidate} -> ${real}`);
      }
    }
  }

  private safeRealpath(path: string): string {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  }

  readFile(relativePath: string): string {
    const absolute = this.resolveSafely(relativePath);
    if (!existsSync(absolute)) throw new WorkspaceError(`file not found: ${relativePath}`);
    return readFileSync(absolute, 'utf8');
  }

  fileExists(relativePath: string): boolean {
    return existsSync(this.resolveSafely(relativePath));
  }

  writeFile(relativePath: string, content: string): string {
    const absolute = this.resolveSafely(relativePath);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
    return absolute;
  }

  applyPatch(relativePath: string, hunks: Array<{ search: string; replace: string }>): PatchResult {
    const before = this.readFile(relativePath);
    const result = applySearchReplace(before, hunks);
    if (result.ok && result.appliedHunks > 0) {
      this.writeFile(relativePath, result.content);
    }
    return result;
  }

  deleteFile(relativePath: string): void {
    const absolute = this.resolveSafely(relativePath);
    if (!existsSync(absolute)) throw new WorkspaceError(`file not found: ${relativePath}`);
    rmSync(absolute, { force: true });
  }

  tree(maxEntries = 400): string {
    const entries: string[] = [];
    const walk = (dir: string, prefix: string): void => {
      if (entries.length >= maxEntries) return;
      let listing: string[] = [];
      try {
        listing = readdirSorted(dir);
      } catch {
        return;
      }
      for (const entry of listing) {
        if (entries.length >= maxEntries) return;
        if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === '.next') continue;
        const absolute = join(dir, entry);
        const isDir = (() => {
          try {
            return lstatSync(absolute).isDirectory();
          } catch {
            return false;
          }
        })();
        entries.push(`${prefix}${entry}${isDir ? '/' : ''}`);
        if (isDir) walk(absolute, `${prefix}${entry}/`);
      }
    };
    walk(this.root, '');
    return entries.join('\n');
  }
}

function readdirSorted(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .map((e) => e.name)
    .sort();
}
