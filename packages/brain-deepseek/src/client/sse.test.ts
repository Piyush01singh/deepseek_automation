import { describe, expect, it } from 'vitest';
import { createAccumulator, accumulate, parseFragment, splitSseLines, completionFragments } from './sse.js';

it('keeps the initial response text and excludes the generated session title', () => {
  const acc = createAccumulator();
  const stream = [
    'data: {"v":{"response":{"message_id":2,"fragments":[{"type":"RESPONSE","content":"Hel"}]}}}',
    'data: {"p":"response/fragments/-1/content","o":"APPEND","v":"lo"}',
    'event: title\ndata: {"content":"Example title"}',
  ].join('\n\n');
  for (const part of completionFragments(stream)) accumulate(acc, part);
  expect(acc).toMatchObject({ messageId: '2', content: 'Hello' });
});

describe('splitSseLines', () => {
  it('splits complete lines and buffers partial ones', () => {
    const buffer = { value: '' };
    expect(splitSseLines('data: {"v":"a"}\ndata: {"v":"b', buffer)).toEqual([{ event: null, data: '{"v":"a"}' }]);
    expect(buffer.value).toBe('data: {"v":"b');
    expect(splitSseLines('"}\n', buffer)).toEqual([{ event: null, data: '{"v":"b"}' }]);
  });
});

describe('parseFragment', () => {
  it('tracks reasoning then content segments', () => {
    const state = { segment: 'content' as const };
    const reasoning = parseFragment('{"p":"REASONING","v":"let me thi"}', state);
    expect(reasoning).toEqual({ kind: 'reasoning', text: 'let me thi' });
    const more = parseFragment('{"v":"nk"}', state);
    expect(more).toEqual({ kind: 'reasoning', text: 'nk' });
    const content = parseFragment('{"p":"RESPONSE","v":"# Hello"}', state);
    expect(content).toEqual({ kind: 'content', text: '# Hello' });
    const after = parseFragment('{"v":" world"}', state);
    expect(after).toEqual({ kind: 'content', text: ' world' });
  });

  it('extracts message ids and finish reasons', () => {
    const state = { segment: 'content' as const };
    expect(parseFragment('{"message_id":"m-1"}', state)).toEqual({ kind: 'meta', messageId: 'm-1' });
    expect(parseFragment('{"finish_reason":"stop"}', state)).toEqual({ kind: 'meta', finishReason: 'stop' });
  });

  it('ignores junk and [DONE]', () => {
    const state = { segment: 'content' as const };
    expect(parseFragment('[DONE]', state)).toBeNull();
    expect(parseFragment('not json', state)).toBeNull();
    expect(parseFragment('{"v":123}', state)).toBeNull();
  });

  it('parses the real chat.deepseek.com completion stream shapes', () => {
    const state = { segment: 'content' as const };
    // First line of a real stream: numeric response_message_id.
    expect(
      parseFragment('{"request_message_id":1,"response_message_id":2,"model_type":"default"}', state),
    ).toEqual({ kind: 'meta', messageId: '2' });
    // Nested response object with numeric message_id.
    expect(
      parseFragment(
        '{"v":{"response":{"message_id":2,"parent_id":1,"role":"ASSISTANT","status":"WIP"}}}',
        state,
      ),
    ).toEqual({ kind: 'meta', messageId: '2' });
    // BATCH deltas: token usage and quasi_status carry no usable metadata.
    expect(
      parseFragment(
        '{"p":"response","o":"BATCH","v":[{"p":"accumulated_token_usage","v":65},{"p":"quasi_status","v":"FINISHED"}]}',
        state,
      ),
    ).toBeNull();
    // BATCH deltas with a real status item yield the stop finish reason.
    expect(
      parseFragment('{"p":"response","o":"BATCH","v":[{"p":"response/status","v":"FINISHED"}]}', state),
    ).toEqual({ kind: 'meta', finishReason: 'stop' });
    // Path-form status delta: metadata, never literal content text.
    expect(parseFragment('{"p":"response/status","o":"SET","v":"FINISHED"}', state)).toEqual({
      kind: 'meta',
      finishReason: 'stop',
    });
    // Top-level content payload.
    expect(parseFragment('{"content":"Ok"}', state)).toEqual({ kind: 'content', text: 'Ok' });
    // Ignorable metadata lines.
    expect(parseFragment('{"updated_at":1797166511.976693}', state)).toBeNull();
    expect(parseFragment('{"click_behavior":"none","auto_resume":false}', state)).toBeNull();
  });

  it('parses path-form numeric message ids', () => {
    const state = { segment: 'content' as const };
    expect(parseFragment('{"p":"response/message_id","o":"SET","v":7}', state)).toEqual({
      kind: 'meta',
      messageId: '7',
    });
  });
});

describe('accumulator', () => {
  it('accumulates full streams', () => {
    const state = { segment: 'content' as const };
    const acc = createAccumulator();
    accumulate(acc, parseFragment('{"p":"REASONING","v":"plan..."}', state)!);
    accumulate(acc, parseFragment('{"p":"RESPONSE","v":"<write_file path=\\"a.ts\\">x</write_file>"}', state)!);
    accumulate(acc, parseFragment('{"message_id":"m9"}', state)!);
    expect(acc.reasoning).toBe('plan...');
    expect(acc.content).toBe('<write_file path="a.ts">x</write_file>');
    expect(acc.messageId).toBe('m9');
  });
});
