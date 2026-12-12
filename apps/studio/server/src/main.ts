import { serve } from '@hono/node-server';
import { resolve } from 'node:path';
import { openDatabase } from '@deepseek-automation/shared';
import { EventBus } from './bus.js';
import { ProjectRunner, defaultRunPipeline } from './runner.js';
import { PreviewManager } from './preview.js';
import { defaultBrainLogin, defaultBrainStatus } from './brain.js';
import { createStudioApp } from './app.js';

const PORT = Number(process.env.STUDIO_PORT ?? 4311);
const db = openDatabase();
const bus = new EventBus();
const runner = new ProjectRunner({ db, bus, runPipeline: defaultRunPipeline });
const previews = new PreviewManager();

const app = createStudioApp({
  db,
  bus,
  runner,
  previews,
  workspacesDir: resolve('data/workspaces'),
  brainStatus: () => defaultBrainStatus(),
  brainLogin: defaultBrainLogin,
});

const server = serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`studio backend listening on http://127.0.0.1:${info.port}`);
});

const shutdown = (): void => {
  void previews.stopAll().then(() => {
    server.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
