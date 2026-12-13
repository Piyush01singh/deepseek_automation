import type { Phase } from '@deepseek-automation/shared';
import { makeEvent } from '@deepseek-automation/shared';
import type { OrchestratorOptions, RunContext } from './types.js';
import { planPrompt, buildTurnPrompt, healTurnPrompt, truncate } from './prompts.js';
import { PhaseRunner } from './phase-runner.js';
import { extractManifest, remainingManifest } from './manifest.js';
import { workspaceTree } from './scaffold.js';
import { extractReferencedPaths } from './loop-breaker.js';
import type { Workspace } from '../tools/workspace.js';
import type { VerificationResult } from '../verifier/verifier.js';

export function phaseStarted(ctx: RunContext): void {
  ctx.emit(makeEvent('phase_started', { runId: ctx.runId, phase: ctx.phase, attempt: ctx.attempt }));
}

export function phaseFinished(ctx: RunContext, ok: boolean, summary: string): void {
  ctx.emit(makeEvent('phase_finished', { runId: ctx.runId, phase: ctx.phase, ok, summary }));
}

export function childContext(base: RunContext, phase: Phase, attempt = 0): RunContext {
  return { ...base, phase, attempt };
}

export async function runPlanPhase(
  runner: PhaseRunner,
  ctx: RunContext,
  options: Pick<OrchestratorOptions, 'prompt' | 'template'>,
): Promise<string> {
  ctx.phase = 'PLAN';
  phaseStarted(ctx);
  await runner.freshSession();
  const { turn } = await runner.runBrainTurn(planPrompt(options.prompt, options.template), {
    model: 'deepseek-v4-pro',
    thinking: true,
  });
  const plan = turn.content.trim();
  runner.workspace.writeFile('PLAN.md', plan + '\n');
  ctx.emit(makeEvent('file_changed', { runId: ctx.runId, phase: ctx.phase, path: 'PLAN.md', op: 'write' }));
  phaseFinished(ctx, true, `plan written (${plan.split('\n').length} lines)`);
  return plan;
}

export interface BuildPhaseResult {
  complete: boolean;
  turnsUsed: number;
  lastSummary: string;
}

export async function runBuildPhase(
  runner: PhaseRunner,
  ctx: RunContext,
  options: OrchestratorOptions & { plan: string },
): Promise<BuildPhaseResult> {
  ctx.phase = 'BUILD';
  phaseStarted(ctx);
  await runner.freshSession();
  const maxTurns = options.maxBuildTurns ?? 12;
  const buildModel = options.buildModel ?? 'deepseek-v4-flash';
  let turnsUsed = 0;
  let lastSummary = '';
  let staleTurns = 0;
  let previousRemaining: string[] | null = null;

  while (turnsUsed < maxTurns) {
    turnsUsed += 1;
    ctx.attempt = turnsUsed;
    const remaining = remainingManifest(options.plan, runner.workspace);
    if (remaining.length === 0 && turnsUsed > 1) {
      lastSummary = 'all manifest files present';
      break;
    }
    const tree = await workspaceTree(runner.workspace.root);
    const files = collectExistingFiles(runner.workspace, options.plan, options.followUp ? 12 : 4);
    const { parsed } = await runner.runBrainTurn(
      buildTurnPrompt({
        userPrompt: options.followUp
          ? options.prompt + '\nEdit the existing files now. Preserve unrelated changes. File presence does not mean this request is complete.'
          : options.prompt,
        plan: options.plan,
        tree,
        files,
        turnNumber: turnsUsed,
        maxTurns,
        remainingManifest: remaining,
      }),
      { model: buildModel, thinking: false },
    );
    const summary = PhaseRunner.findPhaseComplete(parsed);
    const { applied } = await runner.executeActions(parsed.actions.filter((a) => a.kind !== 'phase_complete'));
    if (summary) {
      lastSummary = summary;
      break;
    }
    const noProgress = previousRemaining !== null && remaining.join() === previousRemaining.join() && applied === 0;
    staleTurns = noProgress ? staleTurns + 1 : 0;
    if (staleTurns >= 2) {
      lastSummary = 'stopped: no progress for 2 consecutive turns';
      break;
    }
    previousRemaining = remaining;
    lastSummary = `turn ${turnsUsed}: ${applied} mutation(s)`;
  }
  phaseFinished(ctx, true, lastSummary);
  return { complete: lastSummary !== '' && !lastSummary.startsWith('stopped'), turnsUsed, lastSummary };
}

function collectExistingFiles(workspace: Workspace, plan: string, max: number) {
  return extractManifest(plan)
    .filter((path) => workspace.fileExists(path))
    .slice(0, max)
    .map((path) => ({ path, content: truncate(readSafe(workspace, path), 400) }));
}

function readSafe(workspace: Workspace, path: string): string {
  try {
    return workspace.readFile(path);
  } catch {
    return '(unreadable)';
  }
}

export async function runHealTurn(
  runner: PhaseRunner,
  ctx: RunContext,
  input: {
    prompt: string;
    plan: string;
    verification: VerificationResult;
    healLoop: number;
    maxHealLoops: number;
    rootCauseMode: boolean;
  },
): Promise<{ summary: string | null; parsed: Awaited<ReturnType<PhaseRunner['runBrainTurn']>>['parsed'] }> {
  ctx.phase = 'HEAL';
  ctx.attempt = input.healLoop;
  if (input.healLoop === 1) phaseStarted(ctx);
  await runner.freshSession();
  const report = input.verification.report;
  const paths = extractReferencedPaths(report).slice(0, 6);
  const files = paths
    .filter((path) => runner.workspace.fileExists(path))
    .map((path) => ({ path, content: readSafe(runner.workspace, path) }));
  const { parsed } = await runner.runBrainTurn(
    healTurnPrompt({
      userPrompt: input.prompt,
      plan: input.plan,
      report,
      files,
      healLoop: input.healLoop,
      maxHealLoops: input.maxHealLoops,
      rootCauseMode: input.rootCauseMode,
    }),
    { model: 'deepseek-v4-pro', thinking: true },
  );
  const summary = PhaseRunner.findPhaseComplete(parsed);
  await runner.executeActions(parsed.actions.filter((a) => a.kind !== 'phase_complete'));
  return { summary, parsed };
}
