import { useState } from 'react';
import { FileEditor } from './FileEditor';
import { PHASES, type SseEvent } from '../api';

export interface ExecutionDrawerProps {
  activePhase: string | null;
  reasoning: string;
  fileChanges: Array<{ path: string; op: string; diff?: string }>;
  verification: { passed: boolean; report: string } | null;
  logs: string[];
  prompt: string;
  busy: boolean;
  onPromptChange: (value: string) => void;
  onSubmit: () => void;
}

export function ExecutionDrawer(props: ExecutionDrawerProps) {
  const [showReasoning, setShowReasoning] = useState(true);
  const [expandedDiff, setExpandedDiff] = useState<string | null>(null);
  return (
    <aside className="flex h-full w-96 shrink-0 flex-col border-l border-neutral-800 bg-neutral-950 text-sm text-neutral-200">
      <div className="border-b border-neutral-800 px-3 py-2">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">Phases</p>
        <div className="flex items-center gap-1">
          {PHASES.map((phase, index) => {
            const activeIndex = props.activePhase ? PHASES.findIndex((p) => p === props.activePhase) : -1;
            const active = props.activePhase === phase;
            const done = activeIndex > index;
            return (
              <div key={phase} className="flex items-center gap-1">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    active ? 'bg-blue-500 text-white' : done ? 'bg-emerald-500/20 text-emerald-400' : 'bg-neutral-800 text-neutral-500'
                  }`}
                >
                  {phase}
                </span>
                {index < PHASES.length - 1 && <span className="text-neutral-600">→</span>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        <section>
          <button
            onClick={() => setShowReasoning((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            DeepThink reasoning <span>{showReasoning ? '▾' : '▸'}</span>
          </button>
          {showReasoning && (
            <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-neutral-900 p-2 text-xs leading-relaxed text-neutral-400">
              {props.reasoning || 'Reasoning will appear here during PLAN/HEAL turns...'}
            </pre>
          )}
        </section>

        <section>
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">File changes</p>
          {props.fileChanges.length === 0 ? (
            <p className="mt-1 text-xs text-neutral-500">No files changed yet</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {props.fileChanges.slice(-30).map((change, index) => (
                <li key={`${change.path}-${index}`} className="text-xs">
                  <button
                    onClick={() => setExpandedDiff(expandedDiff === change.path ? null : change.path)}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left hover:bg-neutral-800/70"
                  >
                    <span
                      className={`font-mono text-[10px] uppercase ${
                        change.op === 'write' ? 'text-emerald-400' : change.op === 'patch' ? 'text-amber-400' : 'text-red-400'
                      }`}
                    >
                      {change.op}
                    </span>
                    <span className="truncate font-mono">{change.path}</span>
                  </button>
                  {expandedDiff === change.path && change.diff && (
                    <pre className="mt-0.5 whitespace-pre-wrap rounded bg-neutral-900 p-2 text-[10px] text-neutral-400">
                      {change.diff}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {props.verification && (
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Verification</p>
            <span
              className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
                props.verification.passed ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
              }`}
            >
              {props.verification.passed ? '✓ PASS' : '✗ FAIL'}
            </span>
            <pre className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-neutral-900 p-2 text-[10px] leading-relaxed text-neutral-400">
              {props.verification.report || 'No report'}
            </pre>
          </section>
        )}

        {props.logs.length > 0 && (
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Tool log</p>
            <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-neutral-900 p-2 text-[10px] text-neutral-500">
              {props.logs.slice(-40).join('\n')}
            </pre>
          </section>
        )}
      </div>

      <div className="border-t border-neutral-800 p-3">
        <FileEditor />
        <textarea
          value={props.prompt}
          onChange={(e) => props.onPromptChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              props.onSubmit();
            }
          }}
          rows={3}
          placeholder="Describe the website to build, or a follow-up edit..."
          className="w-full resize-none rounded-md border border-neutral-700 bg-neutral-900 p-2 text-xs text-neutral-200 placeholder:text-neutral-600 focus:border-neutral-500 focus:outline-none"
        />
        <button
          onClick={props.onSubmit}
          disabled={props.busy || props.prompt.trim().length === 0}
          className="mt-2 w-full rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {props.busy ? 'Building...' : 'Send'}
        </button>
      </div>
    </aside>
  );
}
