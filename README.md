# DeepSeek Web Automation Website-Builder Harness

An autonomous website builder driven by the DeepSeek **web app** (no API key required).
A Playwright-driven transport (`packages/brain-deepseek`) logs into `chat.deepseek.com`,
solves the login proof-of-work, and streams model output into a phase-isolated
build engine (`packages/harness`) that plans, scaffolds, codes, verifies, and
self-heals real websites in local Git-checkpointed workspaces.

## Architecture

```text
packages/
  shared/          Zod SSE event schemas, better-sqlite3 + Drizzle DB, redacting logger
  brain-deepseek/  Hardened DeepSeek web transport (auth, PoW, FIFO queue, account pool, tiktoken)
  harness/         XML tool protocol, sandboxed workspace tools, Playwright verifier, orchestrator, CLI
templates/         vite-react-tailwind | nextjs-tailwind | static-html starters
apps/studio/       Hono SSE backend (4311) + Vite React Tailwind dashboard (4310)
```

### Key pieces

| Module | What it does |
| --- | --- |
| `brain-deepseek` | `0o600 data/auth.json` session snapshots, CDP attach, visible-mode login, `DeepSeekHashV1` PoW solver, per-account FIFO queue (`p-queue`, concurrency 1), multi-account pool with rate-limit cooldown, `js-tiktoken` prompt budgets, optional OpenAI-compatible `node:http` proxy on `127.0.0.1:8787` |
| `harness/protocol` | Raw-fence XML tool protocol (`<write_file>`, `<patch_file>` SEARCH/REPLACE, `<delete_file />`, `<run_cmd />`, `<phase_complete />`) with markdown-fence stripping, truncated-tag salvage, and fuzzy whitespace-tolerant patching |
| `harness/tools` | Path-confined workspace ops, allowlisted `execa` runner (90s timeout, ANSI strip, head+tail output pruning), `simple-git` auto-checkpointing with `rollbackTo()` |
| `harness/verifier` | `tsc --noEmit` gate, `pnpm build` gate, dev server on an ephemeral port, headless Chromium audits (console/page/network errors, ARIA snapshot, horizontal overflow, broken images, empty mount, zero-height sections) at 1280x800 and 390x844 |
| `harness/orchestrator` | `PLAN -> SCAFFOLD -> BUILD -> VERIFY -> HEAL` state machine, fresh DeepSeek session per phase, SHA-256 error-hash loop breaker (identical error twice -> `git reset --hard` + forced `deepseek-v4-pro` thinking; 3 failed heal loops -> `NEEDS_USER_INPUT`), SQLite persistence |
| `studio` | REST + SSE control dashboard with live iframe preview, DeepThink reasoning stream, file diffs, verification badges, checkpoint rollback, and follow-up prompts |

## Requirements

- Node.js 22 LTS and [pnpm](https://pnpm.io) 10+
- A DeepSeek account (free tier works)
- For browser audits / login: the Playwright Chromium deps (`pnpm exec playwright install chromium`, plus system libraries — on Debian/Ubuntu `npx playwright install-deps chromium`)

## Setup

```bash
pnpm install
pnpm exec playwright install chromium   # optional, for login + site audits
```

## Log the brain in

```bash
pnpm brain:login
```

A visible Chromium window opens on `chat.deepseek.com`. Sign in once (including any
WAF challenge); the harness stores `userToken` + cookies in `data/auth.json`
(owner-only permissions). Future PoW refreshes run headless.

Optional: point `DS_CDP=http://127.0.0.1:9333` at a Chromium started with
`--remote-debugging-port=9333` to reuse an already-logged-in profile instead.
Additional accounts can be dropped into `data/accounts/*.json` for the
round-robin pool.

## Build a website from the terminal

```bash
pnpm build-site "A landing page for a specialty tea shop with hero, menu, and contact form" \
  --template vite-react-tailwind \
  --out ./workspaces/tea-shop
```

Flags: `--dry-run` (PLAN only), `--skip-install`, `--no-browser` (skip Chromium audits,
keep tsc/build gates), `--db` (persist runs/turns/verifications to `data/studio.sqlite`).

The terminal streams every phase, reasoning tokens, file writes, checkpoints,
and the final verification report. The finished site lives in `--out`
(`./workspaces/tea-shop`) with its own Git history:

```bash
cd workspaces/tea-shop && git log --oneline
```

## Run the Studio dashboard

```bash
pnpm studio
```

Open http://127.0.0.1:4311 after the build finishes. Studio serves the dashboard
and API together. Use **Login** when signed out. A valid saved session is reused on launch.

**Chat & files** opens by default. Questions use DeepSeek Flash and never start
a project. Recent messages stay in this tab and are included for follow-up
questions. **New chat** clears the conversation in Studio.

For **Attach files to edit**, select up to 12 UTF-8 text or source files totaling
32 KiB. **Request edit** sends all selected names, drafts and instructions to
DeepSeek. Review each changed tab, then use **Save as…** or **Download** for
each file you want to keep. Closing the editor discards unsaved drafts.

If DeepSeek requests human verification while signed in, run `pnpm brain:verify`
from the repository root. In the Chrome window, send a short message, complete
any verification manually, and wait for the command to confirm a reply. Retry
in Studio. DeepSeek may require verification again for another session.

Choose **New Website** to create a project. Watch the phase stepper and DeepThink
reasoning live, inspect file diffs, start an iframe preview (desktop/tablet/mobile),
and roll the workspace back to any git checkpoint with one click.

## Optional OpenAI-compatible proxy

```bash
pnpm brain:start   # http://127.0.0.1:8787/v1/chat/completions, /v1/responses, /health
```

The bearer key is auto-generated at `data/.api-key` (owner-only).

## Tests

All tests are offline — they use mocked SSE streams and never touch DeepSeek.

```bash
pnpm test
```

## Troubleshooting

- **`No auth snapshot at data/auth.json`** — run `pnpm brain:login` first, or check
  `GET /api/brain/status` in Studio.
- **Session expired / 401 from DeepSeek** — re-run `pnpm brain:login`; snapshots are
  checked on startup. Complete verification manually if requested.
- **`429` / "Server busy" / "Messages too frequent"** — the transport cools the
  account down (default 60s) and retries with bounded exponential backoff. Add more
  accounts to `data/accounts/` to spread load.
- **Chromium cannot launch** (`libglib-2.0.so.0: cannot open shared object file`) —
  install the browser system deps (`npx playwright install-deps chromium`) or run
  builds with `--no-browser`; the verifier then enforces the tsc/build gates and
  marks runtime audits `UNAVAILABLE`.
- **Port already in use** — Studio backend: `STUDIO_PORT=4312 pnpm studio`;
  previews pick free ports from 5200 upward; dev sites use `--strictPort` offsets.
- **A build is stuck in `NEEDS_USER_INPUT`** — send a follow-up prompt via the
  Studio drawer (`POST /api/projects/:id/intervene`) describing what to change; the
  orchestrator re-runs with your instruction appended to the original request.
- **Database location** — `data/studio.sqlite` (WAL). Delete it to reset project/run
  history; workspaces are never touched by that.
