import { useState } from 'react';
import type { Project } from '../api';

export type Viewport = 'desktop' | 'tablet' | 'mobile';

const VIEWPORT_WIDTHS: Record<Viewport, string> = {
  desktop: '100%',
  tablet: '768px',
  mobile: '390px',
};

export interface PreviewProps {
  project: Project | null;
  previewUrl: string | null;
  activePhase: string | null;
}

export function Preview(props: PreviewProps) {
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [nonce, setNonce] = useState(0);

  if (!props.project) {
    return (
      <div className="flex flex-1 items-center justify-center bg-neutral-900 text-neutral-500">
        <p>Select or create a project to get started</p>
      </div>
    );
  }

  const isBuilding = props.project.status === 'building' || props.project.status === 'creating';

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-neutral-900">
      <div className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2 text-xs text-neutral-300">
        {(['desktop', 'tablet', 'mobile'] as Viewport[]).map((v) => (
          <button
            key={v}
            onClick={() => setViewport(v)}
            className={`rounded px-2 py-1 capitalize ${viewport === v ? 'bg-white text-neutral-900' : 'hover:bg-neutral-800'}`}
          >
            {v}
          </button>
        ))}
        <div className="flex-1" />
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="rounded px-2 py-1 hover:bg-neutral-800"
          title="Refresh preview"
        >
          ⟳ Refresh
        </button>
        {props.previewUrl && (
          <a href={props.previewUrl} target="_blank" rel="noreferrer" className="rounded px-2 py-1 hover:bg-neutral-800">
            ↗ Open in new tab
          </a>
        )}
      </div>
      <div className="flex flex-1 items-start justify-center overflow-auto p-4">
        {props.previewUrl ? (
          <iframe
            key={`${props.previewUrl}-${nonce}`}
            src={props.previewUrl}
            title="Live preview"
            style={{ width: VIEWPORT_WIDTHS[viewport] }}
            className="h-full min-h-[480px] rounded-lg border border-neutral-700 bg-white shadow-2xl"
          />
        ) : (
          <div className="mt-16 w-full max-w-md text-center">
            <PhaseStepList activePhase={props.activePhase} building={isBuilding} />
            {props.project.status === 'needs_user_input' && (
              <p className="mt-4 rounded-md border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-sm text-orange-300">
                The builder needs your input - send a follow-up prompt in the drawer.
              </p>
            )}
            {props.project.status === 'failed' && (
              <p className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
                The last run failed - check the execution log.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PhaseStepList({ activePhase, building }: { activePhase: string | null; building: boolean }) {
  const steps = ['PLAN', 'SCAFFOLD', 'BUILD', 'VERIFY', 'HEAL'];
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-400">
        {building ? 'Building your website...' : 'No preview yet - start one from the drawer'}
      </p>
      <ol className="space-y-2 text-left">
        {steps.map((step, index) => {
          const activeIndex = activePhase ? steps.indexOf(activePhase) : -1;
          const done = activeIndex > index;
          const active = activePhase === step;
          return (
            <li key={step} className="flex items-center gap-2 text-sm">
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                  active
                    ? 'bg-blue-500 text-white'
                    : done
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : 'bg-neutral-800 text-neutral-500'
                }`}
              >
                {done ? '✓' : index + 1}
              </span>
              <span className={active ? 'text-white' : done ? 'text-neutral-300' : 'text-neutral-500'}>{step}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
