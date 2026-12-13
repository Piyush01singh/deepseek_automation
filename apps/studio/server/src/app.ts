import { Hono, type Context } from 'hono';
import type { Db } from '@deepseek-automation/shared';
import { createProject, getLatestRunForProject, getProject, listProjects } from '@deepseek-automation/shared';
import { CheckpointManager, isTemplateName } from '@deepseek-automation/harness';
import type { EventBus } from './bus.js';
import type { ProjectRunner } from './runner.js';
import type { PreviewManager } from './preview.js';
import type { BrainStatus } from './brain.js';

export interface StudioDeps {
  db: Db;
  bus: EventBus;
  runner: ProjectRunner;
  previews: PreviewManager;
  workspacesDir: string;
  brainStatus: () => BrainStatus | Promise<BrainStatus>;
  brainLogin: () => Promise<{ ok: boolean; message: string }>;
}

export function createStudioApp(deps: StudioDeps): Hono {
  const app = new Hono();

  app.post('/api/projects', async (c) => {
    const body = await c.req.json<{ prompt?: string; name?: string; template?: string }>().catch(() => null);
    const prompt = body?.prompt?.trim();
    if (!prompt) return c.json({ error: 'prompt is required' }, 400);
    const template = body?.template ?? 'vite-react-tailwind';
    if (!isTemplateName(template)) return c.json({ error: `unknown template "${template}"` }, 400);
    const name = body?.name?.trim() || prompt.slice(0, 60);
    const project = createProject(deps.db, {
      name,
      prompt,
      template,
      workspacePath: (await import('./runner.js')).workspacePathFor(deps.workspacesDir, name),
    });
    deps.runner.start(project);
    return c.json({ project }, 201);
  });

  app.get('/api/projects', (c) => {
    const projects = listProjects(deps.db).map((project) => ({
      ...project,
      running: deps.runner.isRunning(project.id),
      previewUrl: deps.previews.urlFor(project.id),
    }));
    return c.json({ projects });
  });

  app.get('/api/projects/:id', (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    const run = getLatestRunForProject(deps.db, project.id) ?? null;
    return c.json({ project, run, previewUrl: deps.previews.urlFor(project.id) });
  });

  app.get('/api/projects/:id/stream', (c) => {
    const projectId = c.req.param('id');
    if (!getProject(deps.db, projectId)) return c.json({ error: 'project not found' }, 404);
    return streamEvents(c, deps.bus, projectId);
  });

  app.post('/api/projects/:id/intervene', async (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    if (deps.runner.isRunning(project.id)) return c.json({ error: 'a run is already in progress' }, 409);
    const body = await c.req.json<{ message?: string }>().catch(() => null);
    const started = deps.runner.start(project, body?.message?.trim() || null);
    return started ? c.json({ ok: true }) : c.json({ error: 'could not start run' }, 409);
  });

  app.post('/api/projects/:id/rollback', async (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    const body = await c.req.json<{ commit?: string }>().catch(() => null);
    if (!body?.commit) return c.json({ error: 'commit is required' }, 400);
    try {
      const checkpoints = new CheckpointManager(project.workspacePath);
      await checkpoints.rollbackTo(body.commit);
      return c.json({ ok: true, commit: body.commit });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  });

  app.get('/api/projects/:id/checkpoints', async (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    const checkpoints = new CheckpointManager(project.workspacePath);
    return c.json({ checkpoints: await checkpoints.listCheckpoints() });
  });

  app.post('/api/projects/:id/preview/start', async (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    try {
      const preview = await deps.previews.start(project.id, project.workspacePath);
      return c.json({ ok: true, ...preview });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  app.post('/api/projects/:id/preview/stop', async (c) => {
    const project = getProject(deps.db, c.req.param('id'));
    if (!project) return c.json({ error: 'project not found' }, 404);
    const stopped = await deps.previews.stop(project.id);
    return c.json({ ok: stopped });
  });

  app.get('/api/brain/status', async (c) => c.json(await deps.brainStatus()));
  app.post('/api/brain/login', async (c) => {
    try {
      return c.json(await deps.brainLogin());
    } catch (error) {
      // Surface the real failure instead of an opaque 500 so the UI can show it.
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'brain login failed' },
        502,
      );
    }
  });

  return app;
}

function streamEvents(c: Context, bus: EventBus, projectId: string): Response {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: unknown, name: string): void => {
        controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(event)}\n\n`));
      };
      for (const event of bus.historyFor(projectId)) send(event, event.type);
      send({ ts: new Date().toISOString(), type: 'open' }, 'open');
      unsubscribe = bus.subscribe(projectId, (event) => send(event, event.type));
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          if (heartbeat) clearInterval(heartbeat);
        }
      }, 15_000);
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    },
  });
}
