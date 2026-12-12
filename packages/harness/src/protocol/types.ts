import { z } from 'zod';

export const writeActionSchema = z.object({
  kind: z.literal('write_file'),
  path: z.string().min(1),
  content: z.string(),
});

export const patchActionSchema = z.object({
  kind: z.literal('patch_file'),
  path: z.string().min(1),
  hunks: z.array(
    z.object({
      search: z.string(),
      replace: z.string(),
    }),
  ),
});

export const deleteActionSchema = z.object({
  kind: z.literal('delete_file'),
  path: z.string().min(1),
});

export const runCmdActionSchema = z.object({
  kind: z.literal('run_cmd'),
  cmd: z.string().min(1),
});

export const phaseCompleteActionSchema = z.object({
  kind: z.literal('phase_complete'),
  summary: z.string(),
});

export const toolActionSchema = z.discriminatedUnion('kind', [
  writeActionSchema,
  patchActionSchema,
  deleteActionSchema,
  runCmdActionSchema,
  phaseCompleteActionSchema,
]);

export type ToolAction = z.infer<typeof toolActionSchema>;
export type WriteAction = z.infer<typeof writeActionSchema>;
export type PatchAction = z.infer<typeof patchActionSchema>;
export type DeleteAction = z.infer<typeof deleteActionSchema>;
export type RunCmdAction = z.infer<typeof runCmdActionSchema>;
export type PhaseCompleteAction = z.infer<typeof phaseCompleteActionSchema>;

export interface ParseResult {
  actions: ToolAction[];
  warnings: string[];
  salvagedTruncatedWrite: boolean;
}

export const ACTION_TAGS = ['write_file', 'patch_file', 'delete_file', 'run_cmd', 'phase_complete'] as const;
export type ActionTag = (typeof ACTION_TAGS)[number];
