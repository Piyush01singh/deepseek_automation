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
  if (path?.endsWith('/fragments/-1/content')) return current;
  if (!path) return current;
  const upper = path.toUpperCase();
  if (upper.includes('REASONING') || upper.includes('THINK')) return 'reasoning';
  if (upper.includes('RESPONSE') || upper.includes('CONTENT')) return 'content';
  return current;
}

function messageIdFrom(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.length > 0) return value;
  return null;
}

/** Extracts a messageId/finishReason pair from an arbitrary object, if present. */
function metaFrom(record: Record<string, unknown>): { messageId?: string; finishReason?: string } {
  const meta: { messageId?: string; finishReason?: string } = {};
  // First SSE line of a completion: {"request_message_id":1,"response_message_id":2,...}
  const responseMessageId = messageIdFrom(record['response_message_id']);
  if (responseMessageId) meta.messageId = responseMessageId;
  if (typeof record['finish_reason'] === 'string' && record['finish_reason'].length > 0) {
    meta.finishReason = record['finish_reason'];
  }
  const status = record['status'];
  if (status === 'FINISHED') meta.finishReason = 'stop';
  return meta;
}

function parseSingle(raw: string, state: { segment: SegmentKind }): SseFragment | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  return parseRecord(obj, state);
}

function parseRecord(obj: unknown, state: { segment: SegmentKind }): SseFragment | null {
  if (obj === null || typeof obj !== 'object') return null;
  const record = obj as Record<string, unknown>;

  // Top-level message id fields (string or numeric).
  const topLevelId = messageIdFrom(record['message_id']) ?? messageIdFrom(record['response_message_id']);
  if (topLevelId) {
    state.segment = 'content';
    return { kind: 'meta', messageId: topLevelId };
  }

  const path = typeof record['p'] === 'string' ? (record['p'] as string) : undefined;
  const op = typeof record['o'] === 'string' ? (record['o'] as string) : undefined;
  const value = record['v'];
  const topMeta = metaFrom(record);

  // BATCH ops carry an array of {p, o, v} deltas — recurse into each item and
  // merge whatever metadata they yield.
  if (op === 'BATCH' && Array.isArray(value)) {
    const merged: SseFragment = { kind: 'meta' };
    let hasMeta = false;
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        const fragment = parseRecord(item, state);
        if (!fragment) continue;
        if (fragment.messageId) {
          merged.messageId = fragment.messageId;
          hasMeta = true;
        }
        if (fragment.finishReason) {
          merged.finishReason = fragment.finishReason;
          hasMeta = true;
        }
      }
    }
    if (hasMeta) return merged;
    return null;
  }

  // Path-form message ids: {"p":"response/message_id","o":"SET","v":2}
  if (path && path.toUpperCase().includes('MESSAGE_ID')) {
    const id = messageIdFrom(value);
    if (id) {
      state.segment = 'content';
      return { kind: 'meta', messageId: id };
    }
  }

  // Status deltas: {"p":"response/status","o":"SET","v":"FINISHED"} — metadata,
  // never literal content text.
  if (path && /(^|\/)status$/i.test(path) && typeof value === 'string') {
    if (value.toUpperCase() === 'FINISHED') return { kind: 'meta', finishReason: 'stop' };
    return null;
  }

  state.segment = segmentKindForPath(path, state.segment);

  if (typeof value === 'string') return { kind: state.segment, text: value };
  if (value !== null && typeof value === 'object') {
    const inner = value as Record<string, unknown>;
    // {"v":{"response":{"message_id":2,...,"status":"WIP",...}}}
    const response = inner['response'];
    if (response !== null && typeof response === 'object') {
      const responseMeta = metaFrom(response as Record<string, unknown>);
      const id = messageIdFrom((response as Record<string, unknown>)['message_id']);
      if (id || responseMeta.finishReason) {
        state.segment = 'content';
        return {
          kind: 'meta',
          ...(id ? { messageId: id } : {}),
          ...(responseMeta.finishReason ? { finishReason: responseMeta.finishReason } : {}),
        };
      }
    }
    const innerMeta = metaFrom(inner);
    if (innerMeta.messageId || innerMeta.finishReason) {
      state.segment = 'content';
      return {
        kind: 'meta',
        ...(innerMeta.messageId ? { messageId: innerMeta.messageId } : {}),
        ...(innerMeta.finishReason ? { finishReason: innerMeta.finishReason } : {}),
      };
    }
    if (typeof inner['content'] === 'string') return { kind: state.segment, text: inner['content'] };
  }

  // Top-level text fields: {"content":"Ok"}
  if (typeof record['content'] === 'string') return { kind: state.segment, text: record['content'] };
  // Carried-over metadata from the record itself (e.g. finish_reason only).
  if (topMeta.messageId || topMeta.finishReason) {
    return {
      kind: 'meta',
      ...(topMeta.messageId ? { messageId: topMeta.messageId } : {}),
      ...(topMeta.finishReason ? { finishReason: topMeta.finishReason } : {}),
    };
  }
  return null;
}

export function parseFragment(raw: string, state: { segment: SegmentKind }): SseFragment | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === '[DONE]') return null;
  return parseSingle(trimmed, state);
}

/** A completion can start with text embedded in the response metadata. */
export function* completionFragments(body: string): Generator<SseFragment> {
  const state: { segment: SegmentKind } = { segment: 'content' };
  for (const event of body.split(/\r?\n\r?\n/)) {
    if (/^event:\s*(title|update_session|close)\s*$/m.test(event)) continue;
    for (const line of splitSseLines(event + '\n', { value: '' })) {
      if (!line.data || line.data === '[DONE]') continue;
      let record;
      try {
        record = JSON.parse(line.data);
      } catch {
        continue;
      }
      const fragment = parseRecord(record, state);
      if (fragment) yield fragment;
      const parts = record?.p === 'response/fragments' ? record.v : record?.v?.response?.fragments;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part?.type !== 'THINK' && part?.type !== 'RESPONSE') continue;
        state.segment = part.type === 'THINK' ? 'reasoning' : 'content';
        if (typeof part.content === 'string') yield { kind: state.segment, text: part.content };
      }
    }
  }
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
