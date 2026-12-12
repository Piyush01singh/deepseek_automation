import { describe, expect, it } from 'vitest';
import { createAccumulator, accumulate, parseFragment, splitSseLines } from './sse.js';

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
