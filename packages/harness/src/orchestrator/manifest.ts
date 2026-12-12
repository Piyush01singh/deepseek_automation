import type { Workspace } from '../tools/workspace.js';

const PATH_PATTERN = /`?([A-Za-z0-9_@./-]+\.(?:tsx|ts|jsx|js|css|html|json))`?/;

export function extractManifest(plan: string): string[] {
  const section = extractSection(plan, 'Component File Manifest');
  if (!section) return [];
  const paths: string[] = [];
  for (const line of section.split('\n')) {
    const match = PATH_PATTERN.exec(line);
    if (match?.[1]) paths.push(match[1]);
  }
  return Array.from(new Set(paths));
}

export function extractSection(plan: string, heading: string): string | null {
  const pattern = new RegExp(`^#+\\s*${heading}\\s*$`, 'im');
  const match = pattern.exec(plan);
  if (!match || match.index === undefined) return null;
  const start = match.index + match[0].length;
  const rest = plan.slice(start);
  const next = /^#+\s/m.exec(rest);
  return (next && next.index !== undefined ? rest.slice(0, next.index) : rest).trim();
}

export function remainingManifest(plan: string, workspace: Workspace): string[] {
  return extractManifest(plan).filter((path) => !workspace.fileExists(path));
}
