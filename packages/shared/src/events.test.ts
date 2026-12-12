import { describe, expect, it } from 'vitest';
import { formatSse, makeEvent, sseEventSchema } from './events.js';

describe('sse events', () => {
  it('builds and validates a phase_started event', () => {
    const event = makeEvent('phase_started', { runId: 'r1', phase: 'PLAN' });
    expect(event.type).toBe('phase_started');
    expect(event.ts).toBeTruthy();
    expect(sseEventSchema.parse(event)).toEqual(event);
  });

  it('formats SSE wire frames', () => {
    const frame = formatSse(makeEvent('run_status', { runId: 'r1', status: 'completed' }));
    expect(frame).toMatch(/^event: run_status\ndata: /);
    expect(frame.endsWith('\n\n')).toBe(true);
  });

  it('rejects unknown event types', () => {
    expect(sseEventSchema.safeParse({ type: 'bogus', runId: 'r', ts: 't' }).success).toBe(false);
  });
});
