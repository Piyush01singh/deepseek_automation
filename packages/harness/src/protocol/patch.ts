export interface PatchResult {
  ok: boolean;
  content: string;
  appliedHunks: number;
  totalHunks: number;
  failures: Array<{ hunk: number; reason: string }>;
}

function normalizeLine(line: string): string {
  return line.trim().replace(/\s+/g, ' ');
}

function findExact(content: string, search: string): number {
  if (search.length === 0) return -1;
  return content.indexOf(search);
}

function findFuzzyLines(content: string, search: string): number {
  const contentLines = content.split('\n');
  const searchLines = search.split('\n').map(normalizeLine);
  if (searchLines.length === 0) return -1;

  for (let start = 0; start <= contentLines.length - searchLines.length; start++) {
    let matched = true;
    for (let offset = 0; offset < searchLines.length; offset++) {
      const contentLine = contentLines[start + offset];
      if (contentLine === undefined || normalizeLine(contentLine) !== searchLines[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return contentLines.slice(0, start).join('\n').length + (start > 0 ? 1 : 0);
    }
  }
  return -1;
}

function findAnchorMatch(content: string, search: string): number {
  const contentLines = content.split('\n');
  const searchLines = search.split('\n');
  if (searchLines.length < 3 || contentLines.length < 3) return -1;
  const first = normalizeLine(searchLines[0] ?? '');
  const last = normalizeLine(searchLines.at(-1) ?? '');
  if (!first || !last) return -1;

  for (let start = 0; start < contentLines.length; start++) {
    if (normalizeLine(contentLines[start] ?? '') !== first) continue;
    for (let end = contentLines.length - 1; end > start; end--) {
      if (normalizeLine(contentLines[end] ?? '') !== last) continue;
      const window = contentLines.slice(start, end + 1).map(normalizeLine);
      const searchWindow = searchLines.map(normalizeLine);
      const hits = searchWindow.filter((line) => window.includes(line)).length;
      if (hits / searchWindow.length >= 0.5) {
        return contentLines.slice(0, start).join('\n').length + 1;
      }
      break;
    }
  }
  return -1;
}

function locate(content: string, search: string): { index: number; strategy: 'exact' | 'fuzzy-lines' | 'anchors' } | null {
  const exact = findExact(content, search);
  if (exact >= 0) return { index: exact, strategy: 'exact' };
  const fuzzy = findFuzzyLines(content, search);
  if (fuzzy >= 0) return { index: fuzzy, strategy: 'fuzzy-lines' };
  const anchor = findAnchorMatch(content, search);
  if (anchor >= 0) return { index: anchor, strategy: 'anchors' };
  return null;
}

function replaceAt(content: string, index: number, search: string, replace: string): string {
  const end = index + search.length;
  if (end > content.length) return replaceFirstLineSpan(content, index, search, replace);
  return content.slice(0, index) + replace + content.slice(end);
}

function replaceFirstLineSpan(content: string, index: number, search: string, replace: string): string {
  const lineCount = search.split('\n').length;
  const lines = content.split('\n');
  const before = content.slice(0, index);
  const beforeLineCount = before.split('\n').length;
  const startLine = Math.max(beforeLineCount - 1, 0);
  const kept = lines.slice(0, startLine).concat(replace.split('\n')).concat(lines.slice(startLine + lineCount));
  return kept.join('\n');
}

export function applySearchReplace(content: string, hunks: Array<{ search: string; replace: string }>): PatchResult {
  const failures: PatchResult['failures'] = [];
  let working = content;
  let applied = 0;

  hunks.forEach((hunk, hunkIndex) => {
    const location = locate(working, hunk.search);
    if (!location) {
      failures.push({ hunk: hunkIndex, reason: 'SEARCH block not found (exact, fuzzy, and anchor match failed)' });
      return;
    }
    working = replaceAt(working, location.index, hunk.search, hunk.replace);
    applied += 1;
  });

  return {
    ok: failures.length === 0,
    content: working,
    appliedHunks: applied,
    totalHunks: hunks.length,
    failures,
  };
}

export function diffStats(before: string, after: string): { added: number; removed: number } {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const beforeSet = new Map<string, number>();
  for (const line of beforeLines) beforeSet.set(line, (beforeSet.get(line) ?? 0) + 1);
  let removed = 0;
  let added = 0;
  const afterSet = new Map<string, number>();
  for (const line of afterLines) {
    const count = beforeSet.get(line) ?? 0;
    if (count > 0) {
      beforeSet.set(line, count - 1);
      afterSet.set(line, (afterSet.get(line) ?? 0) + 1);
    }
  }
  for (const [line, count] of beforeSet) {
    const remaining = count - (afterSet.get(line) ?? 0);
    removed += Math.max(remaining, 0);
  }
  for (const [line, count] of afterSet) {
    void line;
    added += Math.max(count - (beforeSet.get(line) ?? 0), 0);
  }
  return { added, removed };
}

export function unifiedSummary(path: string, before: string, after: string): string {
  const { added, removed } = diffStats(before, after);
  return `${path}: +${added} -${removed}`;
}
