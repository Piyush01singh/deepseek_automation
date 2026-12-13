import { join, resolve } from 'node:path';
import type { Db, ProjectRow, SseEvent } from '@deepseek-automation/shared';
import { updateProject } from '@deepseek-automation/shared';
import type { OrchestratorResult } from '@deepseek-automation/harness';
import { runBuildPipeline } from '@deepseek-automation/harness';
import type { EventBus } from './bus.js';

export interface RunPipelineArgs {
  followUp?: boolean;
  prompt: string;
  template: string;
  outDir: string;
  projectId?: string;
  db?: Db;
  onEvent: (event: SseEvent) => void;
}

export type RunPipelineFn = (args: RunPipelineArgs) => Promise<OrchestratorResult>;

export const defaultRunPipeline: RunPipelineFn = async (args) => {
  const { createDeepSeekClientFromConfig, loadBrainConfig } = await import('@deepseek-automation/brain-deepseek');
  const handle = await createDeepSeekClientFromConfig(loadBrainConfig({}));
  try {
    return await runBuildPipeline({
      followUp: args.followUp,
      prompt: args.prompt,
      template: args.template,
      outDir: args.outDir,
      brain: handle.client,
      db: args.db,
      projectId: args.projectId,
      onEvent: args.onEvent,
    });
  } finally {
    await handle.browser.close().catch(() => undefined);
  }
};

export class ProjectRunner {
  private readonly busy = new Set<string>();

  constructor(private readonly deps: { db: Db; bus: EventBus; runPipeline: RunPipelineFn }) {}

  isRunning(projectId: string): boolean {
    return this.busy.has(projectId);
  }

  start(project: ProjectRow, followUp: string | null = null): boolean {
    if (this.busy.has(project.id)) return false;
    this.busy.add(project.id);
    updateProject(this.deps.db, project.id, { status: 'building' });
    const prompt = followUp ? `${project.prompt}\n\nFollow-up request: ${followUp}` : project.prompt;
    void this.deps
      .runPipeline({
        followUp: Boolean(followUp),
        prompt,
        template: project.template,
        outDir: project.workspacePath,
        projectId: project.id,
        db: this.deps.db,
        onEvent: (event) => this.deps.bus.publish(project.id, event),
      })
      .then((result) => {
        updateProject(this.deps.db, project.id, {
          status: result.ok ? 'ready' : result.status === 'needs_user_input' ? 'needs_user_input' : 'failed',
        });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.deps.bus.publish(project.id, {
          runId: 'server',
          ts: new Date().toISOString(),
          type: 'error',
          message,
        });
        updateProject(this.deps.db, project.id, { status: 'failed' });
        this.deps.bus.publish(project.id, {
          runId: 'server', ts: new Date().toISOString(), type: 'run_status', status: 'failed', message,
        });
      })
      .finally(() => {
        this.busy.delete(project.id);
      });
    return true;
  }
}

export function workspacePathFor(workspacesDir: string, name: string): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'site';
  return resolve(join(workspacesDir, `${slug}-${Date.now().toString(36)}`));
}
