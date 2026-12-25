# epub-workspace

Online EPUB editor — Editor Core sub-project.

## Setup

1. Install Node 24 (use nvm): `nvm install`
2. Install pnpm 10+: `npm i -g pnpm`
3. Install deps: `pnpm install`
4. Push to a local Convex backend, no account needed. In `packages/backend`: `CONVEX_AGENT_MODE=anonymous pnpm exec convex dev --once`. Leave out `--once` to keep it running and push on every change.
5. Run tests at the repo root: `pnpm test`

Step 4 writes `packages/backend/.env.local` and regenerates `packages/backend/convex/_generated/`, which is committed. If `_generated/` conflicts in a merge, run step 4 again instead of resolving it by hand.

Convex functions read these variables from the deployment, not from a local file. All are optional (`packages/backend/convex/convex.config.ts`). Set one with `pnpm exec convex env set <NAME>` in `packages/backend`; it reads the value from a prompt.

| Variable | What it is |
|---|---|
| `BLOB_READ_WRITE_TOKEN` | Read-write token of the private Vercel Blob store |
| `FILE_DELETION_PAUSED` | Any value stops deleting files from Blob while a backup is restored. Remove the variable to resume |

## Project layout

- `packages/backend` — Convex functions, schema and scheduled cleanup
- `apps/editor` — TanStack Start frontend (Phase 4)

## Docs

- `docs/REQUIREMENTS.md` — goals, policies and numbers, phase summary, open questions
- `docs/ARCHITECTURE.md` — modules, data model, flows, security, testing, known debts
- `docs/adr/` — architecture decision records
- `CONTEXT.md` — domain glossary
- `AGENTS.md` — agent conventions (issue tracker, triage labels, domain docs)
