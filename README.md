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

## Spec

See `docs/superpowers/specs/2026-06-05-epub-editor-core-design.md`.
