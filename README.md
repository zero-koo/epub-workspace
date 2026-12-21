# epub-workspace

Online EPUB editor — Editor Core sub-project.

## Setup

1. Install Node 24 (use nvm): `nvm install`
2. Install pnpm 9+: `npm i -g pnpm`
3. Install deps: `pnpm install`
4. Copy env: `cp .env.example .env.local` and fill in values from `vercel env pull`
5. Run tests: `pnpm test`

## Project layout

- `packages/shared-types` — common TS types
- `packages/project-store` — Postgres adapter (only DB caller)
- `packages/asset-store` — Vercel Blob adapter
- `apps/editor` — TanStack Start frontend (Phase 4)

## Docs

- `docs/REQUIREMENTS.md` — goals, policies and numbers, phase summary, open questions
- `docs/ARCHITECTURE.md` — modules, data model, flows, security, testing, known debts
- `docs/adr/` — architecture decision records
- `CONTEXT.md` — domain glossary
- `AGENTS.md` — agent conventions (issue tracker, triage labels, domain docs)
