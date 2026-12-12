export type SegmentKind = 'reasoning' | 'content' | 'meta';

export interface SseFragment {
  kind: SegmentKind;
  text?: string;
  messageId?: string;
  finishReason?: string;
}

export interface ParsedSseLine {
  event: string | null;
  data: string;
}

export function splitSseLines(chunk: string, buffer: { value: string }): ParsedSseLine[] {
  buffer.value += chunk;
  const lines: ParsedSseLine[] = [];
  let index: number;
  while ((index = buffer.value.indexOf('\n')) >= 0) {
    const rawLine = buffer.value.slice(0, index).replace(/\r$/, '');
    buffer.value = buffer.value.slice(index + 1);
    if (rawLine.startsWith('data:')) lines.push({ event: null, data: rawLine.slice(5).trim() });
    else if (rawLine.startsWith('event:')) lines.push({ event: rawLine.slice(6).trim(), data: '' });
  }
  return lines;
}

function segmentKindForPath(path: string | undefined, current: SegmentKind): SegmentKind {
  if (!path) return current;
  const upper = path.toUpperCase();
  if (upper.includes('REASONING') || upper.includes('THINK')) return 'reasoning';
  if (upper.includes('RESPONSE') || upper.includes('CONTENT')) return 'content';
  return current;
}

export function parseFragment(raw: string, state: { segment: SegmentKind }): SseFragment | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === '[DONE]') return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== 'object') return null;
  const record = obj as Record<string, unknown>;

  if (typeof record['message_id'] === 'string') {
    state.segment = 'content';
    return { kind: 'meta', messageId: record['message_id'] };
  }
  if (typeof record['finish_reason'] === 'string' && record['finish_reason'].length > 0) {
    return { kind: 'meta', finishReason: record['finish_reason'] as string };
  }

  const path = typeof record['p'] === 'string' ? (record['p'] as string) : undefined;
  state.segment = segmentKindForPath(path, state.segment);
  const value = record['v'];
  if (typeof value === 'string') return { kind: state.segment, text: value };
  if (value !== null && typeof value === 'object') {
    const inner = value as Record<string, unknown>;
    if (typeof inner['status'] === 'string' && inner['status'] === 'FINISHED') {
      return { kind: 'meta', finishReason: 'stop' };
    }
    if (typeof inner['content'] === 'string') return { kind: state.segment, text: inner['content'] };
  }
  return null;
}

export interface StreamAccumulator {
  reasoning: string;
  content: string;
  messageId: string | null;
  finishReason: string | null;
}

export function createAccumulator(): StreamAccumulator {
  return { reasoning: '', content: '', messageId: null, finishReason: null };
}

export function accumulate(acc: StreamAccumulator, fragment: SseFragment): void {
  if (fragment.kind === 'reasoning' && fragment.text !== undefined) acc.reasoning += fragment.text;
  else if (fragment.kind === 'content' && fragment.text !== undefined) acc.content += fragment.text;
  else if (fragment.kind === 'meta') {
    if (fragment.messageId) acc.messageId = fragment.messageId;
    if (fragment.finishReason) acc.finishReason = fragment.finishReason;
  }
}
