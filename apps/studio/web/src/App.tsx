import { useCallback, useEffect, useRef, useState } from 'react';
import { api, openEventStream, type Checkpoint, type Project, type SseEvent } from './api';
import { Sidebar } from './components/Sidebar';
import { Chat } from './components/Chat';
import { Preview } from './components/Preview';
import { ExecutionDrawer } from './components/ExecutionDrawer';

const TEMPLATES = ['vite-react-tailwind', 'nextjs-tailwind', 'static-html'];

interface ProjectTrace {
  activePhase: string | null;
  reasoning: string;
  fileChanges: Array<{ path: string; op: string; diff?: string }>;
  verification: { passed: boolean; report: string } | null;
  logs: string[];
}

const EMPTY_TRACE: ProjectTrace = {
  activePhase: null,
  reasoning: '',
  fileChanges: [],
  verification: null,
  logs: [],
};

export default function App() {
  const [chat, setChat] = useState(true);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [brain, setBrain] = useState<{ authed: boolean; message: string }>({ authed: false, message: 'checking...' });
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [trace, setTrace] = useState<ProjectTrace>(EMPTY_TRACE);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [template, setTemplate] = useState(TEMPLATES[0] ?? 'vite-react-tailwind');
  const [busy, setBusy] = useState(false);
  const closeStreamRef = useRef<(() => void) | null>(null);

  const activeId = useRef<string | null>(null);
  const refreshProjects = useCallback(async (): Promise<void> => {
    const { projects: list } = await api.listProjects();
    setProjects(list);
  }, []);

  const refreshCheckpoints = useCallback(async (projectId: string): Promise<void> => {
    try {
      const { checkpoints: list } = await api.checkpoints(projectId);
      if (activeId.current === projectId) setCheckpoints(list);
    } catch {
      setCheckpoints([]);
    }
  }, []);

  const selectProject = useCallback(
    async (id: string | null): Promise<void> => {
      activeId.current = id;
      closeStreamRef.current?.();
      closeStreamRef.current = null;
      setTrace(EMPTY_TRACE);
      setCheckpoints([]);
      setPreviewUrl(null);
      setSelectedId(id);
      if (!id) return;
      const detail = await api.getProject(id);
      if (activeId.current !== id) return;
      setPreviewUrl(detail.previewUrl ?? null);
      if (detail.project.status !== 'creating') await refreshCheckpoints(id);
      if (activeId.current !== id) return;
      closeStreamRef.current = openEventStream(id, (event) => handleEvent(event, id));
    },
    [refreshCheckpoints],
  );

  const handleEvent = (event: SseEvent, projectId: string): void => {
    setTrace((prev) => reduceTrace(prev, event));
    if (event.type === 'checkpoint') void refreshCheckpoints(projectId);
    if (event.type === 'run_status') {
      void refreshProjects();
    }
  };

  useEffect(() => {
    void refreshProjects().catch(() => undefined);
    void api
      .brainStatus()
      .then(setBrain)
      .catch(() => setBrain({ authed: false, message: 'backend unreachable' }));
    return () => closeStreamRef.current?.();
  }, [refreshProjects]);

  const submit = async (): Promise<void> => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      if (selectedId) {
        await api.intervene(selectedId, text);
      } else {
        const { project } = await api.createProject(text, template);
        setProjects((prev) => [project, ...prev]);
        await selectProject(project.id);
      }
      setPrompt('');
    } catch (error) {
      setTrace((prev) => ({ ...prev, logs: [...prev.logs, error instanceof Error ? error.message : String(error)] }));
    } finally {
      setBusy(false);
    }
  };

  const rollback = async (commit: string): Promise<void> => {
    if (!selectedId) return;
    try {
      await api.rollback(selectedId, commit);
      setPreviewUrl(null);
      await refreshCheckpoints(selectedId);
    } catch (error) {
      setTrace((prev) => ({ ...prev, logs: [...prev.logs, error instanceof Error ? error.message : String(error)] }));
    }
  };

  const startPreview = async (): Promise<void> => {
    if (!selectedId) return;
    try {
      const { url } = await api.previewStart(selectedId);
      setPreviewUrl(url);
    } catch (error) {
      setTrace((prev) => ({ ...prev, logs: [...prev.logs, error instanceof Error ? error.message : String(error)] }));
    }
  };

  const stopPreview = async (): Promise<void> => {
    if (!selectedId) return;
    await api.previewStop(selectedId).catch(() => undefined);
    setPreviewUrl(null);
  };

  const doLogin = async (): Promise<void> => {
    setBrain({ authed: false, message: 'login window opened - complete it in Chromium' });
    try {
      const result = await api.brainLogin();
      setBrain({ authed: result.ok, message: result.message });
    } catch (error) {
      setBrain({ authed: false, message: error instanceof Error ? error.message : 'login failed' });
    }
  };

  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const hasVerdict = trace.verification !== null && trace.verification.passed;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-neutral-900 text-neutral-100">
      <Sidebar
        projects={projects}
        selectedId={selectedId}
        brainAuthed={brain.authed}
        brainMessage={brain.message}
        checkpoints={checkpoints}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        onChat={() => { setChat(true); void selectProject(null); }}
        onSelect={(id) => { setChat(false); void selectProject(id || null); }}
        onRollback={(commit) => void rollback(commit)}
        onLogin={() => void doLogin()}
      />
      <div className={chat ? 'flex min-w-0 flex-1' : 'hidden'}><Chat /></div>
      {!chat && <main className="flex min-w-0 flex-1 flex-col">
        {selected && (
          <div className="flex items-center gap-2 border-b border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-400">
            <span className="font-medium text-neutral-200">{selected.name}</span>
            <span>· {selected.template}</span>
            <div className="flex-1" />
            {previewUrl ? (
              <button onClick={() => void stopPreview()} className="rounded px-2 py-0.5 hover:bg-neutral-800">
                Stop preview
              </button>
            ) : (
              <button onClick={() => void startPreview()} className="rounded px-2 py-0.5 hover:bg-neutral-800">
                Start preview
              </button>
            )}
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <Preview project={selected} previewUrl={previewUrl} activePhase={trace.activePhase} />
          <ExecutionDrawer
            activePhase={trace.activePhase}
            reasoning={trace.reasoning}
            fileChanges={trace.fileChanges}
            verification={trace.verification}
            logs={trace.logs}
            prompt={prompt}
            busy={busy}
            onPromptChange={setPrompt}
            onSubmit={() => void submit()}
          />
        </div>
        {!selected && (
          <div className="flex items-center gap-2 border-t border-neutral-800 bg-neutral-950 px-3 py-2">
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs"
            >
              {TEMPLATES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <span className="text-[10px] text-neutral-500">verification: {hasVerdict ? 'checks shown in drawer' : 'pending'}</span>
          </div>
        )}
      </main>}
    </div>
  );
}

function reduceTrace(prev: ProjectTrace, event: SseEvent): ProjectTrace {
  switch (event.type) {
    case 'phase_started':
      return { ...prev, activePhase: event.phase ?? prev.activePhase };
    case 'phase_finished':
      return prev;
    case 'reasoning_chunk':
      return { ...prev, reasoning: (prev.reasoning + (event.text ?? '')).slice(-8000) };
    case 'content_chunk':
      return prev;
    case 'file_changed':
      return {
        ...prev,
        fileChanges: [...prev.fileChanges, { path: event.path ?? '', op: event.op ?? 'write', diff: event.diff }],
      };
    case 'error':
    case 'tool_log':
      return { ...prev, logs: [...prev.logs, event.message ?? ''].slice(-200) };
    case 'verification':
      return { ...prev, verification: { passed: event.passed ?? false, report: event.report ?? '' } };
    case 'run_status':
      return event.status === 'running' ? EMPTY_TRACE : { ...prev, activePhase: null };
    default:
      return prev;
  }
}
