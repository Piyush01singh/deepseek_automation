import { z } from 'zod';

export const PHASES = ['PLAN', 'SCAFFOLD', 'BUILD', 'VERIFY', 'HEAL'] as const;
export const PHASE_SCHEMA = z.enum(PHASES);
export type Phase = z.infer<typeof PHASE_SCHEMA>;

export const RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'needs_user_input', 'cancelled'] as const;
export const RUN_STATUS_SCHEMA = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RUN_STATUS_SCHEMA>;

export const PROJECT_STATUSES = ['creating', 'building', 'ready', 'failed', 'needs_user_input'] as const;
export const PROJECT_STATUS_SCHEMA = z.enum(PROJECT_STATUSES);
export type ProjectStatus = z.infer<typeof PROJECT_STATUS_SCHEMA>;

export const TOOL_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export const sseEventBase = z.object({
  runId: z.string(),
  ts: z.string(),
});

export const phaseStartedEvent = sseEventBase.extend({
  type: z.literal('phase_started'),
  phase: PHASE_SCHEMA,
  attempt: z.number().int().nonnegative().default(0),
});

export const phaseFinishedEvent = sseEventBase.extend({
  type: z.literal('phase_finished'),
  phase: PHASE_SCHEMA,
  ok: z.boolean(),
  summary: z.string().optional(),
});

export const reasoningChunkEvent = sseEventBase.extend({
  type: z.literal('reasoning_chunk'),
  phase: PHASE_SCHEMA,
  text: z.string(),
});

export const contentChunkEvent = sseEventBase.extend({
  type: z.literal('content_chunk'),
  phase: PHASE_SCHEMA,
  text: z.string(),
});

export const toolLogEvent = sseEventBase.extend({
  type: z.literal('tool_log'),
  phase: PHASE_SCHEMA,
  level: z.enum(TOOL_LOG_LEVELS),
  message: z.string(),
});

export const fileChangedEvent = sseEventBase.extend({
  type: z.literal('file_changed'),
  phase: PHASE_SCHEMA,
  path: z.string(),
  op: z.enum(['write', 'patch', 'delete']),
  diff: z.string().optional(),
});

export const checkpointEvent = sseEventBase.extend({
  type: z.literal('checkpoint'),
  phase: PHASE_SCHEMA,
  commit: z.string(),
  label: z.string(),
});

export const verificationEvent = sseEventBase.extend({
  type: z.literal('verification'),
  phase: PHASE_SCHEMA,
  passed: z.boolean(),
  report: z.string(),
});

export const turnFinishedEvent = sseEventBase.extend({
  type: z.literal('turn_finished'),
  phase: PHASE_SCHEMA,
  model: z.string(),
  promptTokens: z.number(),
  outputTokens: z.number(),
});

export const runStatusEvent = sseEventBase.extend({
  type: z.literal('run_status'),
  status: RUN_STATUS_SCHEMA,
  message: z.string().optional(),
});

export const errorEvent = sseEventBase.extend({
  type: z.literal('error'),
  phase: PHASE_SCHEMA.optional(),
  message: z.string(),
});

export const sseEventSchema = z.discriminatedUnion('type', [
  phaseStartedEvent,
  phaseFinishedEvent,
  reasoningChunkEvent,
  contentChunkEvent,
  toolLogEvent,
  fileChangedEvent,
  checkpointEvent,
  verificationEvent,
  turnFinishedEvent,
  runStatusEvent,
  errorEvent,
]);

export type SseEvent = z.infer<typeof sseEventSchema>;
export type SseEventType = SseEvent['type'];

export function formatSse(event: SseEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function makeEvent<T extends SseEventType>(
  type: T,
  payload: Omit<Extract<z.input<typeof sseEventSchema>, { type: T }>, 'type' | 'ts'>,
): Extract<SseEvent, { type: T }> {
  return sseEventSchema.parse({ type, ts: new Date().toISOString(), ...payload }) as Extract<SseEvent, { type: T }>;
}
