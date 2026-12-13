import { basename, dirname, join, resolve } from 'node:path';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import fg from 'fast-glob';
import { Workspace } from '../tools/workspace.js';
import { runCommand } from '../tools/runner.js';

export function defaultTemplatesRoot(): string {
  let dir = resolve('.');
  for (let i = 0; i < 6; i += 1) {
    const candidate = join(dir, 'templates');
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) return candidate;
    dir = dirname(dir);
  }
  return resolve('templates');
}

export function templateRoot(templatesRoot: string, template: string): string {
  const root = join(templatesRoot, template);
  if (!existsSync(root)) {
    throw new Error(`unknown template "${template}" (looked in ${templatesRoot})`);
  }
  return root;
}

const COPY_IGNORE = ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/.git/**'];

export async function copyTemplate(templateDir: string, workspaceRoot: string): Promise<string[]> {
  const entries = await fg(['**/*'], {
    cwd: templateDir,
    dot: true,
    ignore: COPY_IGNORE,
    onlyFiles: true,
  });
  const copied: string[] = [];
  for (const entry of entries) {
    const from = join(templateDir, entry);
    const to = join(workspaceRoot, entry);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
    copied.push(entry);
  }
  return copied.sort();
}

export async function workspaceTree(root: string, maxEntries = 60): Promise<string> {
  const entries = await fg(['**/*'], {
    cwd: root,
    dot: false,
    ignore: [...COPY_IGNORE, '**/.gitignore', '**/pnpm-lock.yaml', '**/package-lock.json'],
    onlyFiles: true,
  });
  const sorted = entries.sort().slice(0, maxEntries);
  const suffix = entries.length > maxEntries ? `\n... (${entries.length - maxEntries} more files)` : '';
  return sorted.map((entry) => `- ${entry}`).join('\n') + suffix;
}

export async function installDependencies(workspaceRoot: string): Promise<{ ok: boolean; output: string }> {
  if (!hasDependencies(workspaceRoot)) {
    return { ok: true, output: 'no dependencies declared - install skipped' };
  }
  const result = await runCommand('pnpm install --ignore-workspace --prefer-offline', {
    cwd: workspaceRoot,
    timeoutMs: 300_000,
  });
  return {
    ok: result.ok,
    output: [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-4000),
  };
}

export function resolveWorkspace(outDir: string): Workspace {
  const ws = new Workspace(resolve(outDir));
  ws.ensure();
  return ws;
}

export function slugify(text: string, fallback = 'site'): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug.length > 0 ? slug : fallback;
}

export function templateHasPackageJson(templatesRoot: string, template: string): boolean {
  return existsSync(join(templateRoot(templatesRoot, template), 'package.json'));
}

function hasDependencies(workspaceRoot: string): boolean {
  try {
    const raw = readFileSync(join(workspaceRoot, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return Object.keys(pkg.dependencies ?? {}).length > 0 || Object.keys(pkg.devDependencies ?? {}).length > 0;
  } catch {
    return false;
  }
}

export function workspaceProjectName(outDir: string): string {
  return basename(resolve(outDir));
}
