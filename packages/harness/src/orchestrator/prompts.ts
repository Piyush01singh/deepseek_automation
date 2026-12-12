export const TOOL_PROTOCOL_INSTRUCTIONS = `You mutate the workspace ONLY through raw XML tool tags (never JSON, never fenced code blocks around the tags):

<write_file path="relative/path.tsx">
...entire raw file content, verbatim...
</write_file>

<patch_file path="relative/path.tsx">
<<<<<<< SEARCH
...exact existing lines...
=======
...replacement lines...
>>>>>>> REPLACE
</patch_file>

<delete_file path="relative/path.tsx" />

<run_cmd cmd="pnpm add some-package" />

<phase_complete summary="one line describing what was accomplished" />

Rules:
- write_file always replaces the whole file; patch_file SEARCH blocks must match the current file exactly (copy lines verbatim).
- Use multiple tool tags in one response when useful; order matters.
- Only touch files inside the project; never emit absolute paths.
- When the requested work is finished, ALWAYS end with <phase_complete summary="..." />.`;

export function planPrompt(userPrompt: string, template: string): string {
  return `You are the planning phase of an autonomous website builder. The project will be scaffolded from the "${template}" starter template.

Website request:
<request>
${userPrompt}
</request>

Produce ONLY the raw content of PLAN.md (plain markdown, no extra commentary). It must contain exactly these sections:
1. ## Overview - what the site is and who it serves
2. ## Design System - color palette (hex values), typography, spacing, and overall visual style
3. ## Site Sections - the ordered list of page sections with a one-line description each
4. ## Component File Manifest - an exact list of project file paths to create or edit (relative paths, e.g. src/components/Hero.tsx), in build order
5. ## Dependencies - npm packages needed beyond the template defaults (or "none")
6. ## Build Order - which manifest files to create first and how to batch them`;
}

export interface BuildTurnInput {
  userPrompt: string;
  plan: string;
  tree: string;
  files: Array<{ path: string; content: string }>;
  turnNumber: number;
  maxTurns: number;
  remainingManifest: string[];
}

export function buildTurnPrompt(input: BuildTurnInput): string {
  const filesBlock = input.files
    .map((file) => `<file path="${file.path}">\n${truncate(file.content, 400)}\n</file>`)
    .join('\n');
  const remaining =
    input.remainingManifest.length > 0
      ? input.remainingManifest.map((path) => `- ${path}`).join('\n')
      : '(all manifest files exist - review them, fix anything missing, then declare phase_complete)';
  return `${TOOL_PROTOCOL_INSTRUCTIONS}

You are in the BUILD phase (turn ${input.turnNumber}/${input.maxTurns}) of an autonomous website builder.

<original_request>
${input.userPrompt}
</original_request>

<plan>
${input.plan}
</plan>

<workspace_tree>
${input.tree}
</workspace_tree>

<current_files>
${filesBlock || '(workspace is still the untouched template)'}
</current_files>

<manifest_files_remaining>
${remaining}
</manifest_files_remaining>

Create or complete the next 2-4 manifest files in this turn. Follow the plan's design system exactly. When every manifest file exists and is complete, emit <phase_complete summary="..." /> instead of writing more files.`;
}

export interface HealTurnInput {
  userPrompt: string;
  plan: string;
  report: string;
  files: Array<{ path: string; content: string }>;
  healLoop: number;
  maxHealLoops: number;
  rootCauseMode: boolean;
}

export function healTurnPrompt(input: HealTurnInput): string {
  const filesBlock = input.files
    .map((file) => `<file path="${file.path}">\n${file.content}\n</file>`)
    .join('\n');
  const rootCause = input.rootCauseMode
    ? `\nCRITICAL: the previous heal attempt produced IDENTICAL verification errors and was rolled back. Do NOT repeat it. Start with a root-cause analysis of why the error persists, then apply a fundamentally different fix.\n`
    : '';
  return `${TOOL_PROTOCOL_INSTRUCTIONS}
${rootCause}
You are in the HEAL phase (attempt ${input.healLoop}/${input.maxHealLoops}). Verification FAILED.

<original_request>
${input.userPrompt}
</original_request>

<plan>
${input.plan}
</plan>

<verification_report>
${input.report}
</verification_report>

<referenced_files>
${filesBlock || '(no files referenced by the errors)'}
</referenced_files>

Fix ONLY the reported errors using patch_file (preferred) or write_file. Do not redesign the site. When the fixes are applied, emit <phase_complete summary="..." />.`;
}

export function truncate(text: string, maxLines: number): string {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return [...lines.slice(0, maxLines), `... (${lines.length - maxLines} more lines)`].join('\n');
}
