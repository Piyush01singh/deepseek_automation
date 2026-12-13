import { join, resolve } from 'node:path';
import type { Db, SseEvent, RunStatus } from '@deepseek-automation/shared';
import { makeEvent } from '@deepseek-automation/shared';
import { createProject, createRun, createTurn, createVerification, updateRun } from '@deepseek-automation/shared';
import type { OrchestratorOptions, OrchestratorResult, RunContext } from './types.js';
import { MAX_BUILD_TURNS, MAX_HEAL_LOOPS, DEFAULT_BUILD_MODEL, isTemplateName } from './types.js';
import { PhaseRunner, type TurnRecord } from './phase-runner.js';
import { runBuildPhase, runHealTurn, runPlanPhase, childContext } from './phases.js';
import {
  copyTemplate,
  defaultTemplatesRoot,
  installDependencies,
  resolveWorkspace,
  templateHasPackageJson,
  templateRoot,
} from './scaffold.js';
import { CheckpointManager } from '../tools/checkpoint.js';
import { computeErrorHash, LoopBreaker } from './loop-breaker.js';
import { verifySite, type VerificationResult } from '../verifier/verifier.js';

export async function runBuildPipeline(options: OrchestratorOptions): Promise<OrchestratorResult> {
  if (!isTemplateName(options.template)) {
    throw new Error(`unknown template "${options.template}"`);
  }
  const templatesRoot = options.templatesRoot ?? defaultTemplatesRoot();
  const workspace = resolveWorkspace(options.outDir);
  const checkpoints = new CheckpointManager(workspace.root);
  await checkpoints.ensureRepo();

  const runId = options.runId ?? (await ensureRunRow(options, workspace.root));
  const base: RunContext = {
    runId,
    phase: 'PLAN',
    attempt: 0,
    emit: (event: SseEvent) => options.onEvent?.(event),
    log: (level, message) => options.onEvent?.(makeEvent('tool_log', { runId, phase: base.phase, level, message })),
  };
  emitStatus(base, 'running');

  const runner = new PhaseRunner({
    brain: options.brain,
    ctx: base,
    workspace,
    checkpoints,
    onPersistTurn: options.db ? (record) => persistTurn(options.db, runId, record) : undefined,
  });

  const result: OrchestratorResult = {
    ok: false,
    status: 'failed',
    workspacePath: workspace.root,
    planPath: join(workspace.root, 'PLAN.md'),
    verification: null,
    healLoops: 0,
    checkpoints: [],
    error: null,
  };

  try {
    const editing = options.followUp && workspace.fileExists('PLAN.md');
    const plan = editing ? workspace.readFile('PLAN.md') : await runPlanPhase(runner, base, options);
    base.phase = 'SCAFFOLD';
    if (!options.dryRun && !editing) {
      await scaffoldPhase(options, templatesRoot, workspace, checkpoints, base);
    }

    if (options.dryRun) {
      result.ok = true;
      result.status = 'completed';
      result.checkpoints = [await currentHead(checkpoints)];
      emitStatus(base, 'completed', 'dry-run: plan only');
      finishRun(options.db, runId, 'completed', null);
      return result;
    }

    await runBuildPhase(runner, base, { ...options, plan });

    let verification = await verifyAndPersist(options, runId, workspace.root);
    result.verification = verification;

    if (!verification.passed) {
      const healed = await runHealLoops(options, base, runner, checkpoints, runId, plan, verification, result);
      verification = healed.verification;
      result.healLoops = healed.loops;
      result.verification = verification;
    }

    result.ok = verification.passed;
    if (result.ok) {
      const commit = await checkpoints.checkpoint('verified build');
      base.emit(makeEvent('checkpoint', { runId, phase: 'VERIFY', commit, label: 'verified build' }));
    }
    result.status = verification.passed ? 'completed' : 'needs_user_input';
    if (!verification.passed) {
      result.error = 'verification failed after maximum heal loops';
      base.emit(makeEvent('error', { runId, message: result.error }));
    }
    result.checkpoints = [await currentHead(checkpoints)];
    emitStatus(base, result.status, result.error ?? undefined);
    finishRun(options.db, runId, result.status, result.error);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.error = message;
    result.status = 'failed';
    base.emit(makeEvent('error', { runId, message }));
    emitStatus(base, 'failed', message);
    finishRun(options.db, runId, 'failed', message);
    return result;
  }
}

async function runHealLoops(
  options: OrchestratorOptions,
  base: RunContext,
  runner: PhaseRunner,
  checkpoints: CheckpointManager,
  runId: string,
  plan: string,
  initialVerification: VerificationResult,
  result: OrchestratorResult,
): Promise<{ verification: VerificationResult; loops: number }> {
  const maxHealLoops = options.maxHealLoops ?? MAX_HEAL_LOOPS;
  const breaker = new LoopBreaker();
  let verification = initialVerification;
  let previousCheckpoint = await currentHead(checkpoints);
  let loops = 0;

  base.phase = 'HEAL';
  while (!verification.passed && loops < maxHealLoops) {
    loops += 1;
    const loopCheckpoint = await currentHead(checkpoints);
    const hash = computeErrorHash(verification, '');
    const verdict = breaker.record(hash);
    const rootCauseMode = verdict === 'repeat';
    if (rootCauseMode && previousCheckpoint) {
      base.log('warn', `identical error hash detected - rolling back to ${previousCheckpoint.slice(0, 8)}`);
      await checkpoints.rollbackTo(previousCheckpoint);
      base.emit(makeEvent('checkpoint', { runId, phase: 'HEAL', commit: previousCheckpoint, label: 'rollback after identical error hash' }));
    }
    previousCheckpoint = loopCheckpoint ?? previousCheckpoint;

    const healCtx = childContext(base, 'HEAL', loops);
    await runHealTurn(runner, healCtx, {
      prompt: options.prompt,
      plan,
      verification,
      healLoop: loops,
      maxHealLoops,
      rootCauseMode,
    });
    verification = await verifyAndPersist(options, runId, resolve(options.outDir));
    result.verification = verification;
  }
  return { verification, loops };
}

async function scaffoldPhase(
  options: OrchestratorOptions,
  templatesRoot: string,
  workspace: ReturnType<typeof resolveWorkspace>,
  checkpoints: CheckpointManager,
  ctx: RunContext,
): Promise<void> {
  ctx.emit(makeEvent('phase_started', { runId: ctx.runId, phase: 'SCAFFOLD', attempt: 0 }));
  const copied = await copyTemplate(templateRoot(templatesRoot, options.template), workspace.root);
  ctx.log('info', `scaffolded ${copied.length} files from ${options.template}`);
  if (!options.skipInstall && templateHasPackageJson(templatesRoot, options.template)) {
    const install = await installDependencies(workspace.root);
    ctx.log(install.ok ? 'info' : 'warn', install.ok ? 'dependencies installed' : `install issues: ${install.output.slice(0, 300)}`);
  }
  const commit = await checkpoints.checkpoint('scaffold template');
  ctx.emit(makeEvent('checkpoint', { runId: ctx.runId, phase: 'SCAFFOLD', commit, label: 'scaffold template' }));
  ctx.emit(makeEvent('phase_finished', { runId: ctx.runId, phase: 'SCAFFOLD', ok: true, summary: `${copied.length} files` }));
}

async function verifyAndPersist(
  options: OrchestratorOptions,
  runId: string,
  workspaceRoot: string,
): Promise<VerificationResult> {
  const verification = await verifySite({ workspaceRoot, skipBrowser: options.skipBrowser });
  if (options.db) {
    createVerification(options.db, {
      runId,
      passed: verification.passed,
      tscOutput: verification.tsc ? [verification.tsc.stdout, verification.tsc.stderr].join('\n').slice(0, 8000) : null,
      buildOutput: verification.build ? [verification.build.stdout, verification.build.stderr].join('\n').slice(0, 8000) : null,
      consoleErrorsJson: JSON.stringify(verification.audits.flatMap((a) => a.consoleErrors)),
      pageErrorsJson: JSON.stringify(verification.audits.flatMap((a) => a.pageErrors)),
      networkErrorsJson: JSON.stringify(verification.audits.flatMap((a) => a.networkErrors)),
      layoutIssuesJson: JSON.stringify(verification.audits.flatMap((a) => a.layoutIssues)),
      ariaSnapshot: verification.audits.map((a) => a.ariaSnapshot).join('\n\n').slice(0, 8000) || null,
    });
  }
  options.onEvent?.(makeEvent('verification', { runId, phase: 'VERIFY', passed: verification.passed, report: verification.report }));
  return verification;
}

function persistTurn(db: Db | undefined, runId: string, record: TurnRecord): void {
  if (!db) return;
  createTurn(db, {
    runId,
    phase: record.phase,
    model: record.model,
    thinkingEnabled: record.thinkingEnabled ? 1 : 0,
    promptTokens: record.promptTokens,
    outputTokens: record.outputTokens,
    reasoningText: record.reasoningText,
    rawResponse: record.rawResponse,
    parsedActionsJson: record.parsedActionsJson,
    checkpointCommit: record.checkpointCommit,
  });
}

function emitStatus(ctx: RunContext, status: RunStatus, message?: string): void {
  ctx.emit(makeEvent('run_status', { runId: ctx.runId, status, message }));
}

async function currentHead(checkpoints: CheckpointManager): Promise<string> {
  return (await checkpoints.currentHead()) ?? '';
}

async function ensureRunRow(options: OrchestratorOptions, workspacePath: string): Promise<string> {
  if (!options.db) return options.runId ?? 'cli-run';
  if (options.projectId) return createRun(options.db, options.projectId).id;
  const project = createProject(options.db, {
    name: options.prompt.slice(0, 80),
    prompt: options.prompt,
    template: options.template,
    workspacePath,
  });
  const run = createRun(options.db, project.id);
  updateRun(options.db, run.id, { status: 'running', startedAt: Date.now() });
  return run.id;
}

function finishRun(db: Db | undefined, runId: string, status: RunStatus, error: string | null): void {
  void error;
  if (!db) return;
  updateRun(db, runId, { status, finishedAt: Date.now() });
}

export const ORCHESTRATOR_DEFAULTS = { buildModel: DEFAULT_BUILD_MODEL, maxBuildTurns: MAX_BUILD_TURNS, maxHealLoops: MAX_HEAL_LOOPS };
