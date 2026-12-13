import { useState } from 'react';
import type { Checkpoint, Project } from '../api';

const STATUS_COLORS: Record<Project['status'], string> = {
  creating: 'bg-yellow-400',
  building: 'bg-blue-400 animate-pulse',
  ready: 'bg-emerald-400',
  failed: 'bg-red-400',
  needs_user_input: 'bg-orange-400',
};

export interface SidebarProps {
  projects: Project[];
  selectedId: string | null;
  brainAuthed: boolean;
  brainMessage: string;
  checkpoints: Checkpoint[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelect: (id: string) => void;
  onRollback: (commit: string) => void;
  onChat: () => void;
  onLogin: () => void;
}

export function Sidebar(props: SidebarProps) {
  const [showCheckpoints, setShowCheckpoints] = useState(true);
  if (props.collapsed) {
    return (
      <aside className="flex h-full w-10 flex-col items-center gap-3 border-r border-neutral-800 bg-neutral-950 py-3">
        <button
          onClick={props.onToggleCollapse}
          className="rounded px-1.5 py-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          title="Expand sidebar"
        >
          »
        </button>
        <div className="flex flex-col gap-2">
          {props.projects.map((p) => (
            <button
              key={p.id}
              onClick={() => props.onSelect(p.id)}
              title={p.name}
              className={`h-2.5 w-2.5 rounded-full ${STATUS_COLORS[p.status]} ${p.id === props.selectedId ? 'ring-2 ring-white' : ''}`}
            />
          ))}
        </div>
      </aside>
    );
  }
  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-neutral-800 bg-neutral-950 text-sm text-neutral-200">
      <div className="flex items-center justify-between px-3 py-3">
        <h1 className="font-semibold tracking-wide">DeepSeek Studio</h1>
        <button
          onClick={props.onToggleCollapse}
          className="rounded px-1.5 py-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          title="Collapse sidebar"
        >
          «
        </button>
      </div>
      <div className="space-y-2 px-3">
        <button onClick={props.onChat} className="w-full rounded-md border border-neutral-700 py-2 hover:bg-neutral-800">
          Chat &amp; files
        </button>
        <button
          onClick={() => props.onSelect('')}
          className="w-full rounded-md bg-white px-3 py-1.5 font-medium text-neutral-900 hover:bg-neutral-200"
        >
          + New Website
        </button>
      </div>
      <div className="mt-3 flex-1 overflow-y-auto px-2">
        {props.projects.map((project) => (
          <button
            key={project.id}
            onClick={() => props.onSelect(project.id)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-neutral-800/70 ${
              project.id === props.selectedId ? 'bg-neutral-800' : ''
            }`}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_COLORS[project.status]}`} />
            <span className="truncate">{project.name}</span>
          </button>
        ))}
        {props.projects.length === 0 && <p className="px-2 py-4 text-xs text-neutral-500">No projects yet</p>}
      </div>
      {props.selectedId && props.checkpoints.length > 0 && (
        <div className="border-t border-neutral-800 px-3 py-2">
          <button
            onClick={() => setShowCheckpoints((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            Git Checkpoints <span>{showCheckpoints ? '▾' : '▸'}</span>
          </button>
          {showCheckpoints && (
            <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
              {props.checkpoints.slice(0, 12).map((cp) => (
                <li key={cp.hash} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-mono text-neutral-400">
                    {cp.hash.slice(0, 7)} {cp.message.replace('checkpoint: ', '')}
                  </span>
                  <button
                    onClick={() => props.onRollback(cp.hash)}
                    className="rounded border border-neutral-700 px-1.5 py-0.5 text-[10px] text-neutral-300 hover:border-red-500 hover:text-red-400"
                  >
                    Rollback
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="border-t border-neutral-800 px-3 py-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${props.brainAuthed ? 'bg-emerald-400' : 'bg-red-400'}`} />
            DeepSeek {props.brainAuthed ? 'connected' : 'offline'}
          </span>
          {!props.brainAuthed && (
            <button onClick={props.onLogin} className="rounded border border-neutral-700 px-1.5 py-0.5 hover:border-white">
              Login
            </button>
          )}
        </div>
        <p className="mt-1 truncate text-[10px] text-neutral-500" title={props.brainMessage}>
          {props.brainMessage}
        </p>
      </div>
    </aside>
  );
}
