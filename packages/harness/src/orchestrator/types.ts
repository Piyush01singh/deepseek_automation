import type { Phase, RunStatus, SseEvent } from '@deepseek-automation/shared';
import type { BrainClient, ModelKey } from '@deepseek-automation/brain-deepseek';
import type { Db } from '@deepseek-automation/shared';
import type { VerificationResult } from '../verifier/verifier.js';

export interface OrchestratorOptions {
  followUp?: boolean;
  prompt: string;
  template: string;
  outDir: string;
  brain: BrainClient;
  templatesRoot?: string;
  buildModel?: ModelKey | string;
  maxBuildTurns?: number;
  maxHealLoops?: number;
  dryRun?: boolean;
  skipInstall?: boolean;
  skipBrowser?: boolean;
  db?: Db;
  projectId?: string;
  runId?: string;
  onEvent?: (event: SseEvent) => void;
}

export interface OrchestratorResult {
  ok: boolean;
  status: RunStatus;
  workspacePath: string;
  planPath: string | null;
  verification: VerificationResult | null;
  healLoops: number;
  checkpoints: string[];
  error: string | null;
}

export const TEMPLATES = ['vite-react-tailwind', 'nextjs-tailwind', 'static-html'] as const;
export type TemplateName = (typeof TEMPLATES)[number];

export const DEFAULT_BUILD_MODEL: ModelKey = 'deepseek-v4-flash';
export const MAX_BUILD_TURNS = 12;
export const MAX_HEAL_LOOPS = 3;

export function isTemplateName(value: string): value is TemplateName {
  return (TEMPLATES as readonly string[]).includes(value);
}

export interface RunContext {
  runId: string;
  phase: Phase;
  attempt: number;
  emit(event: SseEvent): void;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
}

export interface PhaseOutcome {
  ok: boolean;
  summary: string;
  error?: string;
}
