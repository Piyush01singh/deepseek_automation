export type Phase = 'PLAN' | 'SCAFFOLD' | 'BUILD' | 'VERIFY' | 'HEAL';
export const PHASES: Phase[] = ['PLAN', 'SCAFFOLD', 'BUILD', 'VERIFY', 'HEAL'];

export interface Project {
  id: string;
  name: string;
  prompt: string;
  template: string;
  workspacePath: string;
  status: 'creating' | 'building' | 'ready' | 'failed' | 'needs_user_input';
  activePhase: Phase | null;
  createdAt: number;
  updatedAt: number;
  running?: boolean;
  previewUrl?: string | null;
}

export interface Checkpoint {
  hash: string;
  message: string;
  date: string;
}

export interface SseEvent {
  runId: string;
  ts: string;
  type: string;
  phase?: Phase;
  text?: string;
  path?: string;
  op?: 'write' | 'patch' | 'delete';
  diff?: string;
  level?: string;
  message?: string;
  commit?: string;
  label?: string;
  passed?: boolean;
  report?: string;
  model?: string;
  promptTokens?: number;
  outputTokens?: number;
  status?: string;
  summary?: string;
  ok?: boolean;
}

async function json<T>(response: Response | Promise<Response>): Promise<T> {
  const res = await response;
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `request failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  ask: (message: string): Promise<{ answer: string }> =>
    json(fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }),
    })),
  editFiles: (files: Array<{ name: string; content: string }>, instruction: string): Promise<{ contents: string[] }> =>
    json(fetch('/api/files/edit', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files, instruction }),
    })),
  editFile: (name: string, content: string, instruction: string): Promise<{ content: string }> =>
    json(fetch('/api/file/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, content, instruction }),
    })),
  listProjects: (): Promise<{ projects: Project[] }> => json(fetch('/api/projects')),
  getProject: (id: string): Promise<{ project: Project; previewUrl: string | null }> =>
    json(fetch(`/api/projects/${id}`)),
  createProject: (prompt: string, template: string, name?: string): Promise<{ project: Project }> =>
    json(
      fetch('/api/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, template, name }),
      }),
    ),
  intervene: (id: string, message: string): Promise<{ ok: boolean }> =>
    json(
      fetch(`/api/projects/${id}/intervene`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      }),
    ),
  rollback: (id: string, commit: string): Promise<{ ok: boolean }> =>
    json(
      fetch(`/api/projects/${id}/rollback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ commit }),
      }),
    ),
  checkpoints: (id: string): Promise<{ checkpoints: Checkpoint[] }> =>
    json(fetch(`/api/projects/${id}/checkpoints`)),
  previewStart: (id: string): Promise<{ ok: boolean; url: string }> =>
    json(fetch(`/api/projects/${id}/preview/start`, { method: 'POST' })),
  previewStop: (id: string): Promise<{ ok: boolean }> =>
    json(fetch(`/api/projects/${id}/preview/stop`, { method: 'POST' })),
  brainStatus: (): Promise<{ authed: boolean; message: string }> => json(fetch('/api/brain/status')),
  brainLogin: (): Promise<{ ok: boolean; message: string }> =>
    json(fetch('/api/brain/login', { method: 'POST' })),
};

export function openEventStream(projectId: string, onEvent: (event: SseEvent) => void): () => void {
  const source = new EventSource(`/api/projects/${projectId}/stream`);
  const handler = (name: string): ((e: MessageEvent) => void) => (e: MessageEvent) => {
    try {
      const parsed = JSON.parse(e.data) as SseEvent;
      onEvent({ ...parsed, type: name === 'open' ? 'open' : parsed.type });
    } catch {
      // ignore malformed frames
    }
  };
  const types = [
    'phase_started',
    'phase_finished',
    'reasoning_chunk',
    'content_chunk',
    'tool_log',
    'file_changed',
    'checkpoint',
    'verification',
    'turn_finished',
    'run_status',
    'error',
    'open',
  ];
  for (const type of types) source.addEventListener(type, handler(type) as EventListener);
  return () => source.close();
}
