import type { ActionTag, ParseResult, PatchAction, ToolAction } from './types.js';

const TAG_PATTERN = /<(write_file|patch_file|delete_file|run_cmd|phase_complete)\b([^>]*?)(\/?)>/g;

export function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([a-zA-Z_][\w-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    attrs[match[1] ?? ''] = match[3] ?? match[4] ?? '';
  }
  return attrs;
}

export function stripMarkdownFences(text: string): string {
  return text.replace(/^\s*```[a-zA-Z0-9]*\s*\n([\s\S]*?)\n\s*```\s*$/g, '$1');
}

function findClosing(text: string, tag: ActionTag, from: number): number {
  return text.toLowerCase().indexOf(`</${tag}>`, from);
}

function trimBlock(content: string): string {
  let out = content;
  if (out.startsWith('\r\n')) out = out.slice(2);
  else if (out.startsWith('\n')) out = out.slice(1);
  if (out.endsWith('\r\n')) out = out.slice(0, -2);
  else if (out.endsWith('\n')) out = out.slice(0, -1);
  return out;
}

export function parsePatchInner(inner: string): PatchAction['hunks'] {
  const hunks: PatchAction['hunks'] = [];
  const pattern = /<{5,}\s*SEARCH\s*\n([\s\S]*?)\n={5,}\s*\n([\s\S]*?)\n>{5,}\s*REPLACE/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(inner)) !== null) {
    hunks.push({ search: match[1] ?? '', replace: match[2] ?? '' });
  }
  if (hunks.length === 0) {
    const loose = /<{5,}\s*SEARCH\s*\n([\s\S]*?)={5,}\n([\s\S]*?)>{5,}\s*REPLACE/g;
    while ((match = loose.exec(inner)) !== null) {
      hunks.push({ search: match[1] ?? '', replace: match[2] ?? '' });
    }
  }
  return hunks;
}

interface Opening {
  tag: ActionTag;
  attrsRaw: string;
  selfClosing: boolean;
  index: number;
  end: number;
}

export function parseModelResponse(rawInput: string): ParseResult {
  const warnings: string[] = [];
  const actions: ToolAction[] = [];
  const text = stripMarkdownFences(rawInput);
  let salvagedTruncatedWrite = false;
  let cursor = 0;

  TAG_PATTERN.lastIndex = 0;
  const openings: Opening[] = [];
  let match: RegExpExecArray | null;
  while ((match = TAG_PATTERN.exec(text)) !== null) {
    openings.push({
      tag: match[1] as ActionTag,
      attrsRaw: match[2] ?? '',
      selfClosing: match[3] === '/',
      index: match.index,
      end: match.index + match[0].length,
    });
  }

  for (let i = 0; i < openings.length; i++) {
    const opening = openings[i];
    if (!opening || opening.index < cursor) continue;
    const attrs = parseAttributes(opening.attrsRaw);
    cursor = opening.end;

    if (opening.selfClosing) {
      if (opening.tag === 'delete_file' && attrs['path']) {
        actions.push({ kind: 'delete_file', path: attrs['path'] });
      } else if (opening.tag === 'run_cmd' && attrs['cmd']) {
        actions.push({ kind: 'run_cmd', cmd: attrs['cmd'] });
      } else if (opening.tag === 'phase_complete') {
        actions.push({ kind: 'phase_complete', summary: attrs['summary'] ?? '' });
      } else {
        warnings.push(`self-closed <${opening.tag}> missing required attribute`);
      }
      continue;
    }

    const closingIndex = findClosing(text, opening.tag, opening.end);
    if (closingIndex < 0) {
      if (i === openings.length - 1 && opening.tag === 'write_file') {
        actions.push({
          kind: 'write_file',
          path: attrs['path'] ?? '',
          content: trimBlock(text.slice(opening.end)),
        });
        salvagedTruncatedWrite = true;
        warnings.push(`salvaged truncated <write_file path="${attrs['path'] ?? '?'}"> (missing closing tag)`);
        cursor = text.length;
        continue;
      }
      warnings.push(`<${opening.tag}> opened but never closed; skipped`);
      continue;
    }

    const inner = text.slice(opening.end, closingIndex);
    cursor = closingIndex + `</${opening.tag}>`.length;

    if (opening.tag === 'write_file') {
      if (!attrs['path']) {
        warnings.push('<write_file> missing path attribute');
        continue;
      }
      actions.push({ kind: 'write_file', path: attrs['path'], content: trimBlock(inner) });
    } else if (opening.tag === 'patch_file') {
      if (!attrs['path']) {
        warnings.push('<patch_file> missing path attribute');
        continue;
      }
      const hunks = parsePatchInner(inner);
      if (hunks.length === 0) warnings.push(`<patch_file path="${attrs['path']}"> contains no SEARCH/REPLACE hunk`);
      actions.push({ kind: 'patch_file', path: attrs['path'], hunks });
    } else if (opening.tag === 'phase_complete') {
      actions.push({ kind: 'phase_complete', summary: trimBlock(inner) || (attrs['summary'] ?? '') });
    } else {
      warnings.push(`<${opening.tag}> must be self-closing; ignored body`);
    }
  }

  return { actions, warnings, salvagedTruncatedWrite };
}

export function hasPhaseComplete(raw: string): boolean {
  return parseModelResponse(raw).actions.some((a) => a.kind === 'phase_complete');
}

export function splitActions(actions: ToolAction[]): { mutations: ToolAction[]; commands: ToolAction[] } {
  const mutations = actions.filter((a) => a.kind === 'write_file' || a.kind === 'patch_file' || a.kind === 'delete_file');
  const commands = actions.filter((a) => a.kind === 'run_cmd');
  return { mutations, commands };
}
