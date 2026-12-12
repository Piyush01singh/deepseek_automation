import type { BrainClient, BrainSession, TurnResult } from '@deepseek-automation/brain-deepseek';
import type { RunContext } from './types.js';
import type { Workspace } from '../tools/workspace.js';
import type { CheckpointManager } from '../tools/checkpoint.js';
import type { ParseResult, ToolAction } from '../protocol/types.js';
import { parseModelResponse } from '../protocol/parse.js';
import { runCommand, pruneOutput } from '../tools/runner.js';
import { makeEvent, type SseEvent } from '@deepseek-automation/shared';

export interface TurnRecord {
  phase: string;
  model: string;
  thinkingEnabled: boolean;
  promptTokens: number;
  outputTokens: number;
  reasoningText: string | null;
  rawResponse: string | null;
  parsedActionsJson: string | null;
  checkpointCommit: string | null;
}

export interface PhaseRunnerOptions {
  brain: BrainClient;
  ctx: RunContext;
  workspace: Workspace;
  checkpoints: CheckpointManager;
  onPersistTurn?: (record: TurnRecord) => void;
}

export interface TurnOutcome {
  turn: TurnResult;
  parsed: ParseResult;
  checkpointCommit: string;
}

export class PhaseRunner {
  private session: BrainSession | null = null;

  constructor(private readonly options: PhaseRunnerOptions) {}

  get workspace(): Workspace {
    return this.options.workspace;
  }

  get context(): RunContext {
    return this.options.ctx;
  }

  async freshSession(): Promise<void> {
    this.session = await this.options.brain.createFreshSession();
  }

  private emit(event: SseEvent): void {
    this.options.ctx.emit(event);
  }

  async runBrainTurn(message: string, opts: { model: string; thinking: boolean }): Promise<TurnOutcome> {
    if (!this.session) throw new Error('PhaseRunner used before freshSession()');
    const { ctx, workspace, checkpoints } = this.options;
    const commit = await checkpoints.checkpoint(`before ${ctx.phase} turn ${ctx.attempt}`);
    this.emit(
      makeEvent('checkpoint', { runId: ctx.runId, phase: ctx.phase, commit, label: `before ${ctx.phase} turn ${ctx.attempt}` }),
    );

    const turn = await this.options.brain.turn(this.session, message, {
      model: opts.model,
      thinkingEnabled: opts.thinking,
      onChunk: (kind, text) => {
        this.emit(makeEvent(kind === 'reasoning' ? 'reasoning_chunk' : 'content_chunk', { runId: ctx.runId, phase: ctx.phase, text }));
      },
    });

    const parsed = parseModelResponse(turn.content);
    this.options.onPersistTurn?.({
      phase: ctx.phase,
      model: turn.model,
      thinkingEnabled: turn.thinkingEnabled,
      promptTokens: turn.promptTokens,
      outputTokens: turn.outputTokens,
      reasoningText: turn.reasoning.length > 0 ? turn.reasoning : null,
      rawResponse: turn.content,
      parsedActionsJson: JSON.stringify(parsed.actions),
      checkpointCommit: commit,
    });
    this.emit(
      makeEvent('turn_finished', {
        runId: ctx.runId,
        phase: ctx.phase,
        model: turn.model,
        promptTokens: turn.promptTokens,
        outputTokens: turn.outputTokens,
      }),
    );
    void workspace;
    return { turn, parsed, checkpointCommit: commit };
  }

  get log(): RunContext['log'] {
    return this.options.ctx.log;
  }

  async executeActions(actions: ToolAction[]): Promise<{ applied: number; summary: string[] }> {
    const { ctx, workspace } = this.options;
    const summary: string[] = [];
    let applied = 0;
    for (const action of actions) {
      try {
        if (action.kind === 'write_file') {
          workspace.writeFile(action.path, action.content);
          this.emit(makeEvent('file_changed', { runId: ctx.runId, phase: ctx.phase, path: action.path, op: 'write' }));
          summary.push(`write ${action.path}`);
          applied += 1;
        } else if (action.kind === 'patch_file') {
          const before = workspace.readFile(action.path);
          const result = workspace.applyPatch(action.path, action.hunks);
          if (!result.ok || result.appliedHunks === 0) {
            ctx.log('warn', `patch failed for ${action.path}: ${result.failures.map((f) => f.reason).join('; ')}`);
            continue;
          }
          this.emit(
            makeEvent('file_changed', {
              runId: ctx.runId,
              phase: ctx.phase,
              path: action.path,
              op: 'patch',
              diff: `+${result.appliedHunks}/${result.totalHunks} hunks`,
            }),
          );
          summary.push(`patch ${action.path} (${result.appliedHunks}/${result.totalHunks} hunks)`);
          applied += 1;
          void before;
        } else if (action.kind === 'delete_file') {
          workspace.deleteFile(action.path);
          this.emit(makeEvent('file_changed', { runId: ctx.runId, phase: ctx.phase, path: action.path, op: 'delete' }));
          summary.push(`delete ${action.path}`);
          applied += 1;
        } else if (action.kind === 'run_cmd') {
          const result = await runCommand(action.cmd, { cwd: workspace.root, timeoutMs: 90_000 });
          const output = pruneOutput([result.stdout, result.stderr].filter(Boolean).join('\n'));
          this.emit(
            makeEvent('tool_log', {
              runId: ctx.runId,
              phase: ctx.phase,
              level: result.ok ? 'info' : 'error',
              message: `$ ${action.cmd}\n${output}`,
            }),
          );
          summary.push(`cmd ${action.cmd} (${result.ok ? 'ok' : 'failed'})`);
        }
        // phase_complete is handled by the caller
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.log('error', `action ${action.kind} failed: ${message}`);
        summary.push(`FAILED ${action.kind}: ${message.slice(0, 200)}`);
      }
    }
    return { applied, summary };
  }

  static findPhaseComplete(parsed: ParseResult): string | null {
    const action = parsed.actions.find((a): a is Extract<ToolAction, { kind: 'phase_complete' }> => a.kind === 'phase_complete');
    return action?.summary ?? null;
  }
}
