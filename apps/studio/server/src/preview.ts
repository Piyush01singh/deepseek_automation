import type { RunningServer } from '@deepseek-automation/harness';
import { startDevServer } from '@deepseek-automation/harness';

export class PreviewManager {
  private readonly servers = new Map<string, RunningServer>();
  private nextPort = 5200;

  urlFor(projectId: string): string | null {
    return this.servers.get(projectId)?.url ?? null;
  }

  async start(projectId: string, workspacePath: string): Promise<{ url: string; port: number }> {
    await this.stop(projectId);
    const port = this.nextPort;
    this.nextPort += 1;
    const server = await startDevServer(workspacePath, port);
    this.servers.set(projectId, server);
    return { url: server.url, port: server.port };
  }

  async stop(projectId: string): Promise<boolean> {
    const server = this.servers.get(projectId);
    if (!server) return false;
    this.servers.delete(projectId);
    await server.stop().catch(() => undefined);
    return true;
  }

  async stopAll(): Promise<void> {
    for (const projectId of [...this.servers.keys()]) {
      await this.stop(projectId);
    }
  }
}
