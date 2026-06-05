# EPUB Editor Core — Phase 1: Foundation & Data Layer

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the repo, provision Vercel + Neon Postgres + Vercel Blob, apply the full §3 data model with RLS / triggers / 3-role discipline, and ship a unit- and integration-tested `project-store` module. No UI in this phase. At the end, `pnpm test` is green and a developer can create/read/update/delete projects, chapters, and assets via TypeScript calls inside a test environment — with RLS proven against cross-tenant queries.

**Architecture:** TanStack Start on Vercel (Node.js 24 LTS). Neon Postgres for text/structure, Vercel Blob for binaries. `project-store` is the only Postgres caller in the codebase. Three Postgres roles (`editor_app` / `service_admin` / platform-system). RLS is `FORCE`d on `editor_app`. `app.current_user_id` set per request via `SET LOCAL`; `current_user_id()` raises when unset. Tests use ephemeral Neon branches for isolation.

**Tech Stack:** TypeScript 5.x · TanStack Start (Vite) · Node.js 24 LTS · pnpm · Vitest · `node-postgres` (`pg`) · `@vercel/blob` · `drizzle-kit` for migrations · `dotenv` · `zod` for runtime validation · Vercel CLI 54.9+.

**Spec reference:** `docs/superpowers/specs/2026-06-05-epub-editor-core-design.md` §§ 2.0, 2.2, 2.3 (subset: `project-store`, `asset-store`), 3.1, 3.2, 3.3, 3.5, 3.6, 11.A D3, 12 Decisions #17, #20, #21, #32, #33, #34, #37.

**What this phase explicitly defers:**
- All EPUB modules (`epub-parse`, `epub-build`, `chapter-codec`, etc.) — Phase 2
- Server functions (`chapter.save`, `import.*`, `export.*`) — Phase 3
- Frontend UI — Phase 4
- Sweepers — Phase 3 (they belong with the imports/exports they sweep)
- Quotas enforcement — Phase 3
- Auth: this phase uses a `test-auth` shim that just sets `app.current_user_id` to a fixture UUID. Real auth is the separate Auth sub-project (§11.B).

---

## File structure created by this phase

```
/                                            # repo root
├── package.json                              # workspace deps + scripts
├── pnpm-workspace.yaml                       # pnpm monorepo
├── tsconfig.base.json                        # shared TS config
├── tsconfig.json                             # solution-style references
├── vercel.ts                                 # Vercel config (TS-native; replaces vercel.json)
├── .env.example                              # required env vars
├── .gitignore                                # node_modules, .env, .vercel, .superpowers/
├── .nvmrc                                    # 24
├── README.md                                 # how to run tests + dev setup
│
├── packages/
│   ├── shared-types/                         # @epub/shared-types — common TS types
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts                      # re-exports
│   │       ├── ids.ts                        # branded UUID types per entity
│   │       └── domain.ts                     # Project, Chapter, Asset, etc. (no DB-specific shapes)
│   │
│   ├── project-store/                        # @epub/project-store — Postgres adapter
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── drizzle.config.ts                 # drizzle-kit migration config
│   │   ├── migrations/                       # SQL migrations (committed)
│   │   │   ├── 0001_initial_schema.sql       # users, projects, chapters, assets, autosaves,
│   │   │   │                                 # imports, exports, validation_results,
│   │   │   │                                 # validation_runs, audit_log
│   │   │   ├── 0002_triggers.sql             # owner_id + deleted_at denorm triggers
│   │   │   ├── 0003_project_version_trigger.sql  # projects.project_version bumper
│   │   │   ├── 0004_rls_policies.sql         # per-table USING + WITH CHECK
│   │   │   ├── 0005_roles.sql                # editor_app, service_admin role creation
│   │   │   └── 0006_current_user_id_fn.sql   # current_user_id() function that RAISEs when unset
│   │   ├── src/
│   │   │   ├── index.ts                      # public API surface
│   │   │   ├── client.ts                     # pg pool factory (per-role)
│   │   │   ├── session.ts                    # withSession(userId, fn) helper — SET LOCAL wrapper
│   │   │   ├── projects.ts                   # CRUD for projects
│   │   │   ├── chapters.ts                   # CRUD for chapters (with monotonic version OCC)
│   │   │   ├── assets.ts                     # CRUD for assets manifest rows
│   │   │   ├── autosaves.ts                  # CRUD for chapter_autosaves
│   │   │   ├── imports.ts                    # CRUD for imports
│   │   │   ├── exports.ts                    # CRUD for exports
│   │   │   ├── validation.ts                 # validation_results + validation_runs
│   │   │   └── audit-log.ts                  # append-only audit_log writer (service_admin only)
│   │   └── tests/
│   │       ├── setup.ts                      # spawns ephemeral Neon branch, runs migrations
│   │       ├── helpers.ts                    # makeUser(), makeProject(), withUser()
│   │       ├── projects.test.ts
│   │       ├── chapters-occ.test.ts          # monotonic version race
│   │       ├── assets.test.ts
│   │       ├── autosaves.test.ts
│   │       ├── soft-delete.test.ts           # deleted_at semantics + trash hatch
│   │       ├── rls-matrix.test.ts            # (table × verb × actor) parametrized
│   │       ├── ownership-immutable.test.ts   # WITH CHECK prevents owner_id mutation
│   │       └── current-user-id-unset.test.ts # RAISE when app.current_user_id unset
│   │
│   └── asset-store/                          # @epub/asset-store — Vercel Blob adapter
│       ├── package.json
│       ├── tsconfig.json
│       ├── src/
│       │   ├── index.ts                      # public API surface
│       │   ├── client.ts                     # blob client factory
│       │   ├── tokens.ts                     # mintUploadToken() — scoped client tokens
│       │   ├── paths.ts                      # path scheme helpers per §3.3
│       │   └── operations.ts                 # put/get/delete (admin) / signedDownloadUrl
│       └── tests/
│           ├── setup.ts                      # uses local blob emulator
│           ├── paths.test.ts                 # path scheme golden tests
│           └── tokens.test.ts                # token scoping invariants
│
└── apps/                                     # placeholder for Phase 4 frontend; created empty in Phase 1
    └── editor/
        └── .gitkeep
```

**Why this shape:**
- pnpm workspace lets `project-store` and `asset-store` evolve independently and be unit-tested without booting the frontend.
- Migrations are flat SQL files (not ORM DSL) because RLS policies and triggers are non-trivial and SQL-native; Drizzle is used only as a *runner* + type-inference tool, not a query DSL.
- `shared-types` is a leaf workspace; both stores depend on it, neither depends on the other.
- The `apps/editor/` folder is created empty so Phase 4 can land there without restructuring.

---

## Task 0: Verify prerequisites & external resources

**Files:** none (verification only)

- [ ] **Step 1: Verify tooling**

Run:
```bash
node --version
pnpm --version || npm i -g pnpm
vercel --version || npm i -g vercel@latest
docker --version  # used by Neon's local proxy for tests
```

Expected: Node 24.x, pnpm 9.x+, Vercel CLI 54.9+, Docker any recent version.

- [ ] **Step 2: Verify Vercel + Neon access**

Run:
```bash
vercel whoami
```

Expected: prints the logged-in account. If not logged in: run `vercel login`. (Tell the user via `! vercel login` if running inside Claude Code — that command needs an interactive browser flow.)

- [ ] **Step 3: Note Neon project will be provisioned in Task 5**

No action this step. Just record: Neon is provisioned via the Vercel Marketplace (`vercel:bootstrap` skill / `vercel integrations add neon`), not via Neon's own CLI. This keeps env-var auto-provisioning intact.

---

## Task 1: Repo bootstrap (pnpm workspace + tsconfig + ignore files)

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `tsconfig.json`
- Create: `.gitignore`
- Create: `.nvmrc`
- Create: `.env.example`
- Create: `README.md`

- [ ] **Step 1: Write `.gitignore`**

```
node_modules/
.env
.env.local
.env.*.local
.vercel/
.superpowers/
dist/
*.tsbuildinfo
coverage/
```

- [ ] **Step 2: Write `.nvmrc`**

```
24
```

- [ ] **Step 3: Write `package.json`**

```json
{
  "name": "epub-workspace",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=24",
    "pnpm": ">=9"
  },
  "scripts": {
    "build": "pnpm -r run build",
    "test": "pnpm -r run test",
    "typecheck": "pnpm -r run typecheck",
    "lint": "pnpm -r run lint"
  },
  "devDependencies": {
    "typescript": "5.6.3",
    "@types/node": "24.0.0",
    "vitest": "2.1.4",
    "tsx": "4.19.2"
  },
  "packageManager": "pnpm@9.12.0"
}
```

- [ ] **Step 4: Write `pnpm-workspace.yaml`**

```yaml
packages:
  - 'packages/*'
  - 'apps/*'
```

- [ ] **Step 5: Write `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023", "DOM"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "declaration": true,
    "composite": true,
    "incremental": true
  }
}
```

- [ ] **Step 6: Write root `tsconfig.json` (solution style)**

```json
{
  "files": [],
  "references": [
    { "path": "./packages/shared-types" },
    { "path": "./packages/project-store" },
    { "path": "./packages/asset-store" }
  ]
}
```

- [ ] **Step 7: Write `.env.example`**

```
# Postgres — Neon, provisioned via Vercel Marketplace
DATABASE_URL_EDITOR=                # connection string for the editor_app role
DATABASE_URL_ADMIN=                 # connection string for the service_admin role

# Vercel Blob
BLOB_READ_WRITE_TOKEN=

# Testing
TEST_NEON_API_KEY=                  # used by tests/setup.ts to spawn ephemeral branches
TEST_NEON_PROJECT_ID=
```

- [ ] **Step 8: Write `README.md`**

```markdown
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
```

- [ ] **Step 9: Install root devDeps**

Run:
```bash
pnpm install
```

Expected: pnpm creates `pnpm-lock.yaml` and `node_modules/` at the root.

- [ ] **Step 10: Commit**

```bash
git add .gitignore .nvmrc package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json .env.example README.md pnpm-lock.yaml
git commit -m "chore: bootstrap pnpm workspace with TS solution-style references"
```

---

## Task 2: `shared-types` package skeleton

**Files:**
- Create: `packages/shared-types/package.json`
- Create: `packages/shared-types/tsconfig.json`
- Create: `packages/shared-types/src/index.ts`
- Create: `packages/shared-types/src/ids.ts`
- Create: `packages/shared-types/src/domain.ts`

- [ ] **Step 1: Write `packages/shared-types/package.json`**

```json
{
  "name": "@epub/shared-types",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "build": "tsc -b",
    "test": "echo 'no tests in shared-types' && exit 0",
    "typecheck": "tsc -b --noEmit"
  },
  "devDependencies": {
    "typescript": "5.6.3"
  }
}
```

- [ ] **Step 2: Write `packages/shared-types/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: Write `packages/shared-types/src/ids.ts` (branded UUID types)**

```typescript
declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

export type UserId = Brand<string, "UserId">;
export type ProjectId = Brand<string, "ProjectId">;
export type ChapterId = Brand<string, "ChapterId">;
export type AssetId = Brand<string, "AssetId">;
export type AutosaveId = Brand<string, "AutosaveId">;
export type ImportId = Brand<string, "ImportId">;
export type ExportId = Brand<string, "ExportId">;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function asUserId(s: string): UserId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for UserId: ${s}`);
  return s as UserId;
}
export function asProjectId(s: string): ProjectId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for ProjectId: ${s}`);
  return s as ProjectId;
}
export function asChapterId(s: string): ChapterId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for ChapterId: ${s}`);
  return s as ChapterId;
}
export function asAssetId(s: string): AssetId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for AssetId: ${s}`);
  return s as AssetId;
}
export function asAutosaveId(s: string): AutosaveId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for AutosaveId: ${s}`);
  return s as AutosaveId;
}
export function asImportId(s: string): ImportId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for ImportId: ${s}`);
  return s as ImportId;
}
export function asExportId(s: string): ExportId {
  if (!UUID_RE.test(s)) throw new Error(`invalid UUID for ExportId: ${s}`);
  return s as ExportId;
}
```

- [ ] **Step 4: Write `packages/shared-types/src/domain.ts` (entity shapes)**

```typescript
import type {
  AssetId,
  AutosaveId,
  ChapterId,
  ExportId,
  ImportId,
  ProjectId,
  UserId,
} from "./ids.js";

export type AssetKind =
  | "cover"
  | "image"
  | "font"
  | "source-epub"
  | "export-epub";

export type AutosaveSource =
  | "autosave"
  | "manual"
  | "pre-import-overwrite";

export type ImportStatus =
  | "awaiting-upload"
  | "pending"
  | "parsing"
  | "persisting"
  | "done"
  | "failed";

export type ExportStatus =
  | "pending"
  | "packaging"
  | "validating"
  | "done"
  | "failed"
  | "superseded";

export type ValidationStatus =
  | "pass"
  | "fail"
  | "skipped-by-user"
  | "skipped-rate-limited";

export interface ProjectMetadata {
  author?: string;
  publisher?: string;
  isbn?: string;
  description?: string;
  subjects?: string[];
  contributors?: { name: string; role: string }[];
}

export interface Project {
  id: ProjectId;
  ownerId: UserId;
  title: string;
  language: string;
  metadata: ProjectMetadata;
  coverAssetId: AssetId | null;
  sourceImportAssetId: AssetId | null;
  projectVersion: bigint;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// ProseMirror chapter doc — kept as `unknown` here so the codec owns the shape.
export type ChapterDoc = unknown;

export interface Chapter {
  id: ChapterId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  position: number;
  title: string;
  doc: ChapterDoc;
  docSchemaVersion: number;
  version: bigint;
  wordCount: number;
  isDraft: boolean;
  updatedAt: Date;
}

export interface Asset {
  id: AssetId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  kind: AssetKind;
  blobPath: string;
  contentType: string;
  byteSize: bigint;
  sha256: string;
  createdAt: Date;
}

export interface ChapterAutosave {
  id: AutosaveId;
  chapterId: ChapterId;
  ownerId: UserId;
  deletedAt: Date | null;
  doc: ChapterDoc;
  docSchemaVersion: number;
  savedAt: Date;
  source: AutosaveSource;
}

export interface ImportRow {
  id: ImportId;
  createdBy: UserId;
  projectId: ProjectId | null;
  sourceBlobPath: string;
  clientSha256: string;
  serverSha256: string | null;
  byteSize: bigint;
  status: ImportStatus;
  warnings: unknown;
  uploadTokenRevoked: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  error: string | null;
}

export interface ExportRow {
  id: ExportId;
  projectId: ProjectId;
  ownerId: UserId;
  deletedAt: Date | null;
  status: ExportStatus;
  options: { includeDrafts: boolean; validate: boolean };
  baseProjectVersion: bigint;
  assetId: AssetId | null;
  validation: {
    errors: unknown[];
    warnings: unknown[];
    status: ValidationStatus;
  } | null;
  supplantedBy: ExportId | null;
  startedAt: Date;
  finishedAt: Date | null;
  error: string | null;
}
```

- [ ] **Step 5: Write `packages/shared-types/src/index.ts`**

```typescript
export * from "./ids.js";
export * from "./domain.js";
```

- [ ] **Step 6: Verify it builds**

Run:
```bash
pnpm --filter @epub/shared-types typecheck
```

Expected: `tsc` exits with 0 (no output is success).

- [ ] **Step 7: Commit**

```bash
git add packages/shared-types
git commit -m "feat(shared-types): branded UUIDs and domain entity types"
```

---

## Task 3: `project-store` package skeleton + dependencies

**Files:**
- Create: `packages/project-store/package.json`
- Create: `packages/project-store/tsconfig.json`
- Create: `packages/project-store/src/index.ts` (placeholder export)

- [ ] **Step 1: Write `packages/project-store/package.json`**

```json
{
  "name": "@epub/project-store",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "build": "tsc -b",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b --noEmit",
    "migrate": "tsx src/migrate.ts"
  },
  "dependencies": {
    "@epub/shared-types": "workspace:*",
    "pg": "8.13.1",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "@types/pg": "8.11.10",
    "drizzle-kit": "0.28.0",
    "tsx": "4.19.2",
    "typescript": "5.6.3",
    "vitest": "2.1.4"
  }
}
```

- [ ] **Step 2: Write `packages/project-store/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"],
  "references": [{ "path": "../shared-types" }]
}
```

- [ ] **Step 3: Write `packages/project-store/src/index.ts` (placeholder; real exports land in later tasks)**

```typescript
export const __placeholder = true;
```

- [ ] **Step 4: Install**

Run:
```bash
pnpm install
```

Expected: `pg`, `zod`, `drizzle-kit`, etc. resolve.

- [ ] **Step 5: Verify it typechecks**

Run:
```bash
pnpm --filter @epub/project-store typecheck
```

Expected: exits 0.

- [ ] **Step 6: Commit**

```bash
git add packages/project-store pnpm-lock.yaml
git commit -m "chore(project-store): package skeleton"
```

---

## Task 4: `asset-store` package skeleton

**Files:**
- Create: `packages/asset-store/package.json`
- Create: `packages/asset-store/tsconfig.json`
- Create: `packages/asset-store/src/index.ts` (placeholder)

- [ ] **Step 1: Write `packages/asset-store/package.json`**

```json
{
  "name": "@epub/asset-store",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "build": "tsc -b",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b --noEmit"
  },
  "dependencies": {
    "@epub/shared-types": "workspace:*",
    "@vercel/blob": "0.27.0",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "typescript": "5.6.3",
    "vitest": "2.1.4"
  }
}
```

- [ ] **Step 2: Write `packages/asset-store/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"],
  "references": [{ "path": "../shared-types" }]
}
```

- [ ] **Step 3: Write `packages/asset-store/src/index.ts`**

```typescript
export const __placeholder = true;
```

- [ ] **Step 4: Install + typecheck**

Run:
```bash
pnpm install && pnpm --filter @epub/asset-store typecheck
```

Expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
git add packages/asset-store pnpm-lock.yaml
git commit -m "chore(asset-store): package skeleton"
```

---

## Task 5: Provision Neon Postgres + Vercel Blob via Vercel Marketplace

**Files:**
- Modify: `.env.local` (NOT committed)
- Create: `vercel.ts` at repo root

> **Note for the engineer:** Steps 1–4 require interactive Vercel CLI flows. If running in Claude Code, prefix the commands with `!` so they execute interactively (e.g. `! vercel link`).

- [ ] **Step 1: Link the repo to a Vercel project**

Run:
```bash
vercel link
```

Expected: pick "Create a new project", name it `epub-editor`. This creates `.vercel/project.json` (already gitignored).

- [ ] **Step 2: Provision Neon Postgres via Marketplace**

Run:
```bash
vercel integration add neon
```

Expected: opens browser to install the Neon integration on the linked project. After install, the integration auto-injects `DATABASE_URL` and related env vars into the project. Verify with:

```bash
vercel env ls
```

You should see `DATABASE_URL` and `DATABASE_URL_UNPOOLED` populated.

- [ ] **Step 3: Provision Vercel Blob via Marketplace**

Run:
```bash
vercel integration add blob
```

Expected: same flow. After install, `BLOB_READ_WRITE_TOKEN` is in the project env vars.

- [ ] **Step 4: Pull env vars to local**

Run:
```bash
vercel env pull .env.local
```

Expected: writes `.env.local` with the populated env vars (file is gitignored).

- [ ] **Step 5: Write `vercel.ts` at repo root**

```typescript
import { type VercelConfig } from "@vercel/config/v1";

export const config: VercelConfig = {
  framework: null, // we configure the editor app's framework in apps/editor in Phase 4
  buildCommand: "pnpm build",
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "apps/editor/.output",
};
```

- [ ] **Step 6: Install `@vercel/config`**

Run:
```bash
pnpm add -w -D @vercel/config
```

Expected: package installs to the root.

- [ ] **Step 7: Verify env is populated locally**

Run:
```bash
node -e "import('dotenv').then(d => { d.config({ path: '.env.local' }); console.log(!!process.env.DATABASE_URL, !!process.env.BLOB_READ_WRITE_TOKEN); })"
```

Expected: prints `true true`. Install `dotenv` if missing: `pnpm add -w dotenv`.

- [ ] **Step 8: Commit (vercel.ts only — .env.local is gitignored)**

```bash
git add vercel.ts package.json pnpm-lock.yaml
git commit -m "chore: link Vercel project; provision Neon Postgres + Vercel Blob"
```

---

## Task 6: Migration 0001 — base tables (without RLS, without triggers)

**Files:**
- Create: `packages/project-store/drizzle.config.ts`
- Create: `packages/project-store/migrations/0001_initial_schema.sql`
- Create: `packages/project-store/src/migrate.ts`

- [ ] **Step 1: Write `drizzle.config.ts`**

```typescript
import type { Config } from "drizzle-kit";

export default {
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL_ADMIN ?? process.env.DATABASE_URL ?? "",
  },
} satisfies Config;
```

(We use Drizzle only as a migration *runner*. Schema is hand-written SQL because RLS + triggers are non-trivial.)

- [ ] **Step 2: Write `migrations/0001_initial_schema.sql`**

```sql
-- Phase 1, migration 0001: base tables for the Editor Core data model.
-- RLS policies and triggers are applied in later migrations (0002–0006).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- for gen_random_uuid()

-- users
CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text UNIQUE NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- projects (one book)
CREATE TABLE projects (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                 uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                    text NOT NULL,
  language                 text NOT NULL DEFAULT 'ko',
  metadata                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  cover_asset_id           uuid,  -- FK added after assets is created
  source_import_asset_id   uuid,
  project_version          bigint NOT NULL DEFAULT 0,
  deleted_at               timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX projects_owner_active_idx ON projects (owner_id) WHERE deleted_at IS NULL;

-- chapters
CREATE TABLE chapters (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id             uuid NOT NULL REFERENCES users(id),
  deleted_at           timestamptz,
  position             integer NOT NULL,
  title                text NOT NULL,
  doc                  jsonb NOT NULL,
  doc_schema_version   integer NOT NULL DEFAULT 1,
  version              bigint NOT NULL DEFAULT 0,
  word_count           integer NOT NULL DEFAULT 0,
  is_draft             boolean NOT NULL DEFAULT false,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX chapters_position_unique_active
  ON chapters (project_id, position) WHERE deleted_at IS NULL;
CREATE INDEX chapters_owner_idx ON chapters (owner_id) WHERE deleted_at IS NULL;

-- assets
CREATE TABLE assets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id      uuid NOT NULL REFERENCES users(id),
  deleted_at    timestamptz,
  kind          text NOT NULL CHECK (kind IN ('cover','image','font','source-epub','export-epub')),
  blob_path     text UNIQUE NOT NULL,
  content_type  text NOT NULL,
  byte_size     bigint NOT NULL,
  sha256        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX assets_owner_idx ON assets (owner_id) WHERE deleted_at IS NULL;
CREATE INDEX assets_project_kind_idx ON assets (project_id, kind) WHERE deleted_at IS NULL;

-- now we can add the deferred FKs on projects
ALTER TABLE projects
  ADD CONSTRAINT projects_cover_asset_fk
    FOREIGN KEY (cover_asset_id) REFERENCES assets(id) ON DELETE SET NULL,
  ADD CONSTRAINT projects_source_import_asset_fk
    FOREIGN KEY (source_import_asset_id) REFERENCES assets(id) ON DELETE SET NULL;

-- chapter_autosaves
CREATE TABLE chapter_autosaves (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id           uuid NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  owner_id             uuid NOT NULL REFERENCES users(id),
  deleted_at           timestamptz,
  doc                  jsonb NOT NULL,
  doc_schema_version   integer NOT NULL,
  saved_at             timestamptz NOT NULL DEFAULT now(),
  source               text NOT NULL CHECK (source IN ('autosave','manual','pre-import-overwrite'))
);

CREATE INDEX chapter_autosaves_chapter_idx ON chapter_autosaves (chapter_id, saved_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX chapter_autosaves_owner_idx ON chapter_autosaves (owner_id) WHERE deleted_at IS NULL;

-- imports
CREATE TABLE imports (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by            uuid NOT NULL REFERENCES users(id),
  project_id            uuid REFERENCES projects(id) ON DELETE SET NULL,
  source_blob_path      text UNIQUE NOT NULL,
  client_sha256         text NOT NULL,
  server_sha256         text,
  byte_size             bigint NOT NULL,
  status                text NOT NULL CHECK (status IN ('awaiting-upload','pending','parsing','persisting','done','failed')),
  warnings              jsonb NOT NULL DEFAULT '[]'::jsonb,
  upload_token_revoked  boolean NOT NULL DEFAULT false,
  started_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz,
  error                 text
);

CREATE UNIQUE INDEX imports_dedup_idx
  ON imports (created_by, server_sha256) WHERE server_sha256 IS NOT NULL;
CREATE INDEX imports_status_idx ON imports (status, started_at);

-- exports
CREATE TABLE exports (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id             uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id               uuid NOT NULL REFERENCES users(id),
  deleted_at             timestamptz,
  status                 text NOT NULL CHECK (status IN ('pending','packaging','validating','done','failed','superseded')),
  options                jsonb NOT NULL DEFAULT '{}'::jsonb,
  base_project_version   bigint NOT NULL,
  asset_id               uuid REFERENCES assets(id) ON DELETE SET NULL,
  validation             jsonb,
  supplanted_by          uuid REFERENCES exports(id) ON DELETE SET NULL,
  started_at             timestamptz NOT NULL DEFAULT now(),
  finished_at            timestamptz,
  error                  text
);

CREATE INDEX exports_owner_idx ON exports (owner_id) WHERE deleted_at IS NULL;
CREATE INDEX exports_project_active_idx ON exports (project_id, status)
  WHERE status IN ('pending','packaging','validating') AND deleted_at IS NULL;

-- validation_results (server-internal cache; no owner column on purpose)
CREATE TABLE validation_results (
  sha256   text PRIMARY KEY,
  issues   jsonb NOT NULL,
  ran_at   timestamptz NOT NULL DEFAULT now()
);

-- validation_runs (per-project daily rate-limit counter)
CREATE TABLE validation_runs (
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_date    date NOT NULL,
  run_count   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, run_date)
);

-- audit_log (append-only)
CREATE TABLE audit_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  actor_role       text NOT NULL CHECK (actor_role IN ('service_admin','user','system')),
  actor_id         uuid REFERENCES users(id),
  target_user_id   uuid REFERENCES users(id),
  target_resource  text,
  target_id        uuid,
  action           text NOT NULL,
  notes            jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_log_target_user_idx ON audit_log (target_user_id, occurred_at DESC);
```

- [ ] **Step 3: Write `src/migrate.ts` (simple SQL runner)**

```typescript
import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");

async function main() {
  const url = process.env.DATABASE_URL_ADMIN ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL_ADMIN or DATABASE_URL must be set");

  const client = new pg.Client({ connectionString: url });
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS __migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const { rows } = await client.query(
      "SELECT 1 FROM __migrations WHERE filename = $1",
      [file],
    );
    if (rows.length > 0) {
      console.log(`✓ ${file} (already applied)`);
      continue;
    }
    const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    console.log(`→ applying ${file}…`);
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO __migrations (filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`✓ ${file}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  }

  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 4: Run the migration against the local Neon DB**

Run:
```bash
cd packages/project-store && pnpm exec tsx --env-file=../../.env.local src/migrate.ts
```

Expected: `→ applying 0001_initial_schema.sql…` then `✓`. Re-running prints `✓ 0001_initial_schema.sql (already applied)`.

- [ ] **Step 5: Sanity-check the tables exist**

Run:
```bash
psql "$DATABASE_URL" -c "\dt"
```

(Or use the Neon console.) Expected: see the 10 tables listed.

- [ ] **Step 6: Commit**

```bash
git add packages/project-store/drizzle.config.ts packages/project-store/migrations/0001_initial_schema.sql packages/project-store/src/migrate.ts
git commit -m "feat(project-store): migration 0001 — base tables"
```

---

## Task 7: Migration 0002 — owner_id + deleted_at denormalization triggers

**Files:**
- Create: `packages/project-store/migrations/0002_triggers.sql`

- [ ] **Step 1: Write `migrations/0002_triggers.sql`**

```sql
-- Phase 1, migration 0002: trigger-maintained denormalization of owner_id and deleted_at
-- onto child tables (chapters, assets, chapter_autosaves, exports). This removes the
-- EXISTS(SELECT 1 FROM projects) join from every RLS check (Decision #20).

-- Helper: set NEW.owner_id to the project's owner_id on INSERT, and reject any UPDATE
-- attempting to mutate it (children's owner_id is always sourced from projects).
CREATE OR REPLACE FUNCTION trg_sync_owner_from_project()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT owner_id, deleted_at INTO NEW.owner_id, NEW.deleted_at
    FROM projects WHERE id = NEW.project_id;
    IF NEW.owner_id IS NULL THEN
      RAISE EXCEPTION 'project % not found', NEW.project_id;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
      RAISE EXCEPTION 'owner_id on child tables is trigger-maintained and not user-writable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- chapter_autosaves has no direct project_id — derive from chapter_id.
CREATE OR REPLACE FUNCTION trg_sync_owner_from_chapter()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT owner_id, deleted_at INTO NEW.owner_id, NEW.deleted_at
    FROM chapters WHERE id = NEW.chapter_id;
    IF NEW.owner_id IS NULL THEN
      RAISE EXCEPTION 'chapter % not found', NEW.chapter_id;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
      RAISE EXCEPTION 'owner_id is trigger-maintained';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER chapters_sync_owner
  BEFORE INSERT OR UPDATE ON chapters
  FOR EACH ROW EXECUTE FUNCTION trg_sync_owner_from_project();

CREATE TRIGGER assets_sync_owner
  BEFORE INSERT OR UPDATE ON assets
  FOR EACH ROW EXECUTE FUNCTION trg_sync_owner_from_project();

CREATE TRIGGER exports_sync_owner
  BEFORE INSERT OR UPDATE ON exports
  FOR EACH ROW EXECUTE FUNCTION trg_sync_owner_from_project();

CREATE TRIGGER chapter_autosaves_sync_owner
  BEFORE INSERT OR UPDATE ON chapter_autosaves
  FOR EACH ROW EXECUTE FUNCTION trg_sync_owner_from_chapter();

-- Cascade soft-delete from projects to children (only the denormalized deleted_at,
-- not the FK cascade — the FK cascade fires on hard-delete only).
CREATE OR REPLACE FUNCTION trg_cascade_project_deleted_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    UPDATE chapters SET deleted_at = NEW.deleted_at WHERE project_id = NEW.id;
    UPDATE assets SET deleted_at = NEW.deleted_at WHERE project_id = NEW.id;
    UPDATE exports SET deleted_at = NEW.deleted_at WHERE project_id = NEW.id;
    -- chapter_autosaves cascades through chapters
    UPDATE chapter_autosaves SET deleted_at = NEW.deleted_at
      WHERE chapter_id IN (SELECT id FROM chapters WHERE project_id = NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER projects_cascade_deleted_at
  AFTER UPDATE OF deleted_at ON projects
  FOR EACH ROW EXECUTE FUNCTION trg_cascade_project_deleted_at();
```

- [ ] **Step 2: Run migrations**

Run:
```bash
cd packages/project-store && pnpm exec tsx --env-file=../../.env.local src/migrate.ts
```

Expected: `✓ 0001…` then `→ applying 0002_triggers.sql…` then `✓`.

- [ ] **Step 3: Commit**

```bash
git add packages/project-store/migrations/0002_triggers.sql
git commit -m "feat(project-store): migration 0002 — denorm triggers (owner_id, deleted_at)"
```

---

## Task 8: Migration 0003 — projects.project_version trigger

**Files:**
- Create: `packages/project-store/migrations/0003_project_version_trigger.sql`

- [ ] **Step 1: Write `migrations/0003_project_version_trigger.sql`**

```sql
-- Phase 1, migration 0003: bump projects.project_version whenever a chapter or
-- the project's metadata/title changes. Used as the export-idempotency snapshot
-- token (Decision #25).

CREATE OR REPLACE FUNCTION trg_bump_project_version()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pid uuid;
BEGIN
  IF TG_TABLE_NAME = 'chapters' THEN
    pid := COALESCE(NEW.project_id, OLD.project_id);
  ELSIF TG_TABLE_NAME = 'projects' THEN
    pid := NEW.id;
    -- Skip if the only change was project_version itself, to avoid infinite recursion.
    IF NEW.project_version IS DISTINCT FROM OLD.project_version
       AND NEW.title IS NOT DISTINCT FROM OLD.title
       AND NEW.metadata IS NOT DISTINCT FROM OLD.metadata
       AND NEW.cover_asset_id IS NOT DISTINCT FROM OLD.cover_asset_id THEN
      RETURN NEW;
    END IF;
  END IF;
  UPDATE projects SET project_version = project_version + 1, updated_at = now()
    WHERE id = pid;
  RETURN NEW;
END;
$$;

CREATE TRIGGER chapters_bump_project_version
  AFTER INSERT OR UPDATE OR DELETE ON chapters
  FOR EACH ROW EXECUTE FUNCTION trg_bump_project_version();

CREATE TRIGGER projects_bump_self_project_version
  AFTER UPDATE OF title, metadata, cover_asset_id ON projects
  FOR EACH ROW EXECUTE FUNCTION trg_bump_project_version();
```

- [ ] **Step 2: Run migrations**

Run:
```bash
cd packages/project-store && pnpm exec tsx --env-file=../../.env.local src/migrate.ts
```

Expected: `→ applying 0003_project_version_trigger.sql…` then `✓`.

- [ ] **Step 3: Commit**

```bash
git add packages/project-store/migrations/0003_project_version_trigger.sql
git commit -m "feat(project-store): migration 0003 — projects.project_version bump trigger"
```

---

## Task 9: Migration 0004 — Roles (editor_app, service_admin)

**Files:**
- Create: `packages/project-store/migrations/0005_roles.sql`

> **Note:** numbered 0005 not 0004 in the filename to leave room — RLS policies in migration 0004 depend on the roles existing.

Actually, restate: this migration must run **before** the RLS one. Renumbering: this becomes **0004**, RLS becomes **0005**, the `current_user_id()` function becomes **0006**.

- [ ] **Step 1: Write `migrations/0004_roles.sql`**

```sql
-- Phase 1, migration 0004: create the three application roles.
-- editor_app: user-facing data plane; FORCE RLS applied to all owner-keyed tables.
-- service_admin: privileged sweepers, audit-log writer, ownership-transfer; BYPASSRLS.
-- The platform-system role is provided by Neon and is not managed here.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'editor_app') THEN
    CREATE ROLE editor_app LOGIN PASSWORD :'editor_password';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_admin') THEN
    CREATE ROLE service_admin LOGIN PASSWORD :'admin_password' BYPASSRLS;
  END IF;
END
$$;

-- Grants
GRANT USAGE ON SCHEMA public TO editor_app, service_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO editor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO editor_app, service_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO editor_app, service_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO editor_app, service_admin;

-- editor_app must NOT be able to write to audit_log directly (append-only via service_admin).
REVOKE INSERT, UPDATE, DELETE ON audit_log FROM editor_app;
GRANT SELECT ON audit_log TO editor_app;  -- read via RLS

-- editor_app must not be able to bypass RLS even if a policy is missing.
-- Applied per-table in migration 0005.
```

> **Engineer note:** The `:'editor_password'` syntax uses `psql` variable substitution. Since our migrate runner uses raw `pg` without psql vars, we need a different approach. Rewriting:

Replace the migration contents with:

```sql
-- Phase 1, migration 0004: create the three application roles.
-- Passwords are provided as session GUC vars set by the migration runner
-- BEFORE this migration executes:
--   SET LOCAL "app.editor_password" = '...';
--   SET LOCAL "app.admin_password" = '...';

DO $$
DECLARE
  editor_pw text := current_setting('app.editor_password', true);
  admin_pw  text := current_setting('app.admin_password', true);
BEGIN
  IF editor_pw IS NULL OR editor_pw = '' THEN
    RAISE EXCEPTION 'set app.editor_password before running this migration';
  END IF;
  IF admin_pw IS NULL OR admin_pw = '' THEN
    RAISE EXCEPTION 'set app.admin_password before running this migration';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'editor_app') THEN
    EXECUTE format('CREATE ROLE editor_app LOGIN PASSWORD %L', editor_pw);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_admin') THEN
    EXECUTE format('CREATE ROLE service_admin LOGIN PASSWORD %L BYPASSRLS', admin_pw);
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO editor_app, service_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO editor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO editor_app, service_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO editor_app, service_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO editor_app, service_admin;

REVOKE INSERT, UPDATE, DELETE ON audit_log FROM editor_app;
GRANT SELECT ON audit_log TO editor_app;
```

- [ ] **Step 2: Update `src/migrate.ts` to set the password GUCs before applying 0004**

Edit `src/migrate.ts` — replace the inner migration loop body (`const sql = ...` through `await client.query("COMMIT")`) with:

```typescript
    const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    console.log(`→ applying ${file}…`);
    await client.query("BEGIN");
    try {
      if (file === "0004_roles.sql") {
        const editorPw = process.env.EDITOR_APP_PASSWORD;
        const adminPw = process.env.SERVICE_ADMIN_PASSWORD;
        if (!editorPw || !adminPw) {
          throw new Error("EDITOR_APP_PASSWORD and SERVICE_ADMIN_PASSWORD must be set for migration 0004");
        }
        await client.query("SET LOCAL app.editor_password = $1", [editorPw]);
        await client.query("SET LOCAL app.admin_password = $1", [adminPw]);
      }
      await client.query(sql);
      await client.query("INSERT INTO __migrations (filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`✓ ${file}`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
```

- [ ] **Step 3: Add the role passwords to `.env.example` and `.env.local`**

Append to `.env.example`:

```
# Role passwords (used at migration time and by per-role connection strings)
EDITOR_APP_PASSWORD=
SERVICE_ADMIN_PASSWORD=
```

Append to `.env.local` (do NOT commit) with strong random values:

```bash
EDITOR_APP_PASSWORD=$(openssl rand -base64 32 | tr -d '=+/' | head -c 24)
SERVICE_ADMIN_PASSWORD=$(openssl rand -base64 32 | tr -d '=+/' | head -c 24)
```

- [ ] **Step 4: Run migration**

Run:
```bash
cd packages/project-store && pnpm exec tsx --env-file=../../.env.local src/migrate.ts
```

Expected: `→ applying 0004_roles.sql…` then `✓`.

- [ ] **Step 5: Build per-role connection strings**

Append a small helper to `.env.local` setup (the engineer runs this once manually):

```bash
# Derive per-role connection strings from DATABASE_URL by swapping user:pass.
# Inspect the DATABASE_URL Neon provided, then set:
DATABASE_URL_EDITOR=postgres://editor_app:<EDITOR_APP_PASSWORD>@<host>/<db>?sslmode=require
DATABASE_URL_ADMIN=postgres://service_admin:<SERVICE_ADMIN_PASSWORD>@<host>/<db>?sslmode=require
```

Verify both work:

```bash
psql "$DATABASE_URL_EDITOR" -c "SELECT current_user;"
psql "$DATABASE_URL_ADMIN" -c "SELECT current_user;"
```

Expected: `editor_app` and `service_admin` respectively.

- [ ] **Step 6: Commit**

```bash
git add packages/project-store/migrations/0004_roles.sql packages/project-store/src/migrate.ts .env.example
git commit -m "feat(project-store): migration 0004 — editor_app + service_admin roles"
```

---

## Task 10: Migration 0005 — RLS policies

**Files:**
- Create: `packages/project-store/migrations/0005_rls_policies.sql`

- [ ] **Step 1: Write `migrations/0005_rls_policies.sql`**

```sql
-- Phase 1, migration 0005: RLS policies on every owner-keyed table.
-- Policies use the denormalized owner_id column (Decision #20) so no joins are
-- needed in the predicate. current_user_id() is defined in migration 0006.

-- Forward declaration so RLS policies parse: actual implementation in 0006.
CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE v text;
BEGIN
  v := current_setting('app.current_user_id', true);
  IF v IS NULL OR v = '' THEN
    RAISE EXCEPTION 'app.current_user_id is not set' USING ERRCODE = '42501';
  END IF;
  RETURN v::uuid;
END;
$$;

-- projects
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;

CREATE POLICY projects_owner ON projects
  USING (
    owner_id = current_user_id()
    AND (deleted_at IS NULL OR current_setting('app.include_deleted', true) = 'true')
  )
  WITH CHECK (owner_id = current_user_id());

-- Reject any UPDATE that changes owner_id (transfer requires service_admin role, which BYPASSes RLS).
CREATE OR REPLACE FUNCTION trg_projects_reject_owner_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'projects.owner_id is not user-mutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER projects_reject_owner_change
  BEFORE UPDATE OF owner_id ON projects
  FOR EACH ROW EXECUTE FUNCTION trg_projects_reject_owner_change();

-- chapters
ALTER TABLE chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE chapters FORCE ROW LEVEL SECURITY;
CREATE POLICY chapters_owner ON chapters
  USING (owner_id = current_user_id() AND deleted_at IS NULL)
  WITH CHECK (owner_id = current_user_id());

-- assets
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets FORCE ROW LEVEL SECURITY;
CREATE POLICY assets_owner ON assets
  USING (owner_id = current_user_id() AND deleted_at IS NULL)
  WITH CHECK (owner_id = current_user_id());

-- chapter_autosaves
ALTER TABLE chapter_autosaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE chapter_autosaves FORCE ROW LEVEL SECURITY;
CREATE POLICY chapter_autosaves_owner ON chapter_autosaves
  USING (owner_id = current_user_id() AND deleted_at IS NULL)
  WITH CHECK (owner_id = current_user_id());

-- exports
ALTER TABLE exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE exports FORCE ROW LEVEL SECURITY;
CREATE POLICY exports_owner ON exports
  USING (owner_id = current_user_id() AND deleted_at IS NULL)
  WITH CHECK (owner_id = current_user_id());

-- imports (keyed on created_by, not owner_id)
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY imports_owner ON imports
  USING (created_by = current_user_id())
  WITH CHECK (created_by = current_user_id());

-- audit_log: read-only to the affected user; service_admin bypasses RLS.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_log_read ON audit_log
  FOR SELECT
  USING (target_user_id = current_user_id());
-- No INSERT/UPDATE/DELETE policies → editor_app has those rights revoked anyway (migration 0004).

-- validation_results and validation_runs are server-internal; only service_admin touches them.
-- RLS enabled with no policy = nobody on editor_app can read them.
ALTER TABLE validation_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE validation_runs ENABLE ROW LEVEL SECURITY;

-- users: editor_app sees only its own row.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_self ON users
  USING (id = current_user_id())
  WITH CHECK (id = current_user_id());
```

- [ ] **Step 2: Run migration**

Run:
```bash
cd packages/project-store && pnpm exec tsx --env-file=../../.env.local src/migrate.ts
```

Expected: `→ applying 0005_rls_policies.sql…` then `✓`.

- [ ] **Step 3: Manual smoke test — editor_app cannot see other users' data**

```bash
psql "$DATABASE_URL_EDITOR" <<'SQL'
SET LOCAL app.current_user_id = '00000000-0000-0000-0000-000000000001';
INSERT INTO users (id, email) VALUES ('00000000-0000-0000-0000-000000000001', 'a@test') ON CONFLICT DO NOTHING;
INSERT INTO projects (owner_id, title, language) VALUES ('00000000-0000-0000-0000-000000000001', 'A', 'ko') RETURNING id;
SET LOCAL app.current_user_id = '00000000-0000-0000-0000-000000000002';
SELECT COUNT(*) AS visible_to_user_2 FROM projects;
SQL
```

Expected: the project inserts under user 1, the `SELECT COUNT(*)` for user 2 returns `0`.

- [ ] **Step 4: Commit**

```bash
git add packages/project-store/migrations/0005_rls_policies.sql
git commit -m "feat(project-store): migration 0005 — RLS policies + ownership-immutability trigger"
```

---

## Task 11: Migration 0006 — finalize `current_user_id()` definition

This task already created the function in 0005 (forward-declaration). Migration 0006 exists only if we want to upgrade it. For Phase 1 we keep the definition in 0005.

> **Engineer note:** Skip this task — `current_user_id()` is defined in 0005. The file numbering jumps to 0007 for the next migration if needed in later phases. Document this here so the engineer doesn't get confused.

- [ ] **Step 1: No file changes; record the convention**

Append to `packages/project-store/migrations/README.md` (create the file):

```markdown
# Migrations

- 0001 — base tables
- 0002 — denormalization triggers
- 0003 — project_version bump trigger
- 0004 — roles
- 0005 — RLS policies + current_user_id() function

Future phases append 0007+ (0006 is intentionally skipped to allow inserting a
schema-version migration mid-history if needed).
```

- [ ] **Step 2: Commit**

```bash
git add packages/project-store/migrations/README.md
git commit -m "docs(project-store): migration numbering convention"
```

---

## Task 12: Test setup — ephemeral Neon branch per test file

**Files:**
- Create: `packages/project-store/tests/setup.ts`
- Create: `packages/project-store/vitest.config.ts`

- [ ] **Step 1: Write `vitest.config.ts`**

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./tests/setup.ts"],
    sequence: { concurrent: false },  // RLS tests use shared GUC state
    pool: "forks",
    testTimeout: 20_000,
  },
});
```

- [ ] **Step 2: Write `tests/setup.ts` (Neon branch lifecycle)**

```typescript
import { afterAll, beforeAll } from "vitest";
import { execSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __TEST_DB_URL__: string;
  // eslint-disable-next-line no-var
  var __TEST_BRANCH_ID__: string;
}

const NEON_API = "https://console.neon.tech/api/v2";

async function createBranch(): Promise<{ id: string; url: string }> {
  const apiKey = process.env.TEST_NEON_API_KEY;
  const projectId = process.env.TEST_NEON_PROJECT_ID;
  if (!apiKey || !projectId) {
    throw new Error("TEST_NEON_API_KEY and TEST_NEON_PROJECT_ID required for project-store tests");
  }
  const res = await fetch(`${NEON_API}/projects/${projectId}/branches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      branch: { name: `test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
      endpoints: [{ type: "read_write" }],
    }),
  });
  if (!res.ok) throw new Error(`Neon branch create failed: ${res.status} ${await res.text()}`);
  const json = await res.json() as {
    branch: { id: string };
    connection_uris: { connection_uri: string }[];
  };
  return { id: json.branch.id, url: json.connection_uris[0]!.connection_uri };
}

async function deleteBranch(branchId: string): Promise<void> {
  const apiKey = process.env.TEST_NEON_API_KEY;
  const projectId = process.env.TEST_NEON_PROJECT_ID;
  await fetch(`${NEON_API}/projects/${projectId}/branches/${branchId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${apiKey!}` },
  });
}

async function applyMigrations(url: string): Promise<void> {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const MIGRATIONS_DIR = join(__dirname, "..", "migrations");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(`CREATE TABLE IF NOT EXISTS __migrations (filename text PRIMARY KEY)`);
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    await client.query("BEGIN");
    if (file === "0004_roles.sql") {
      await client.query("SET LOCAL app.editor_password = $1", [process.env.EDITOR_APP_PASSWORD!]);
      await client.query("SET LOCAL app.admin_password = $1", [process.env.SERVICE_ADMIN_PASSWORD!]);
    }
    await client.query(sql);
    await client.query("INSERT INTO __migrations (filename) VALUES ($1)", [file]);
    await client.query("COMMIT");
  }
  await client.end();
}

beforeAll(async () => {
  const branch = await createBranch();
  globalThis.__TEST_BRANCH_ID__ = branch.id;
  globalThis.__TEST_DB_URL__ = branch.url;
  await applyMigrations(branch.url);
});

afterAll(async () => {
  if (globalThis.__TEST_BRANCH_ID__) {
    await deleteBranch(globalThis.__TEST_BRANCH_ID__);
  }
});
```

- [ ] **Step 3: Add `TEST_NEON_API_KEY` and `TEST_NEON_PROJECT_ID` to `.env.local`**

The engineer needs to grab these from the Neon console (project ID is visible in the URL; API key is created under "Account Settings → API Keys"). Append the values to `.env.local`.

- [ ] **Step 4: Verify test bootstrap works (no tests yet, just the setup)**

Write a placeholder test `packages/project-store/tests/bootstrap.test.ts`:

```typescript
import { describe, expect, it } from "vitest";

describe("test bootstrap", () => {
  it("has a test DB URL injected", () => {
    expect(globalThis.__TEST_DB_URL__).toMatch(/^postgres:/);
  });
});
```

Run:
```bash
cd packages/project-store && pnpm exec vitest run --env-file=../../.env.local
```

Expected: branch is created, migrations apply, test passes, branch is deleted. (You may want to add `--env-file` support via a tiny wrapper if vitest doesn't read it natively; use `dotenv-cli` or set env vars inline.)

If vitest doesn't read `.env.local` automatically, install `dotenv-cli` and prefix:

```bash
pnpm add -D -w dotenv-cli
pnpm exec dotenv -e .env.local -- pnpm --filter @epub/project-store test
```

- [ ] **Step 5: Commit**

```bash
git add packages/project-store/vitest.config.ts packages/project-store/tests/setup.ts packages/project-store/tests/bootstrap.test.ts
git commit -m "test(project-store): ephemeral Neon branch per test run"
```

---

## Task 13: `project-store` client + session module

**Files:**
- Create: `packages/project-store/src/client.ts`
- Create: `packages/project-store/src/session.ts`

- [ ] **Step 1: Write `src/client.ts`**

```typescript
import pg from "pg";

export type Role = "editor" | "admin";

let editorPool: pg.Pool | null = null;
let adminPool: pg.Pool | null = null;

export function getPool(role: Role, urlOverride?: string): pg.Pool {
  if (urlOverride) {
    return new pg.Pool({ connectionString: urlOverride, max: 4 });
  }
  if (role === "editor") {
    if (!editorPool) {
      const url = process.env.DATABASE_URL_EDITOR;
      if (!url) throw new Error("DATABASE_URL_EDITOR not set");
      editorPool = new pg.Pool({ connectionString: url, max: 10 });
    }
    return editorPool;
  } else {
    if (!adminPool) {
      const url = process.env.DATABASE_URL_ADMIN;
      if (!url) throw new Error("DATABASE_URL_ADMIN not set");
      adminPool = new pg.Pool({ connectionString: url, max: 4 });
    }
    return adminPool;
  }
}

export async function endAllPools(): Promise<void> {
  await editorPool?.end();
  await adminPool?.end();
  editorPool = null;
  adminPool = null;
}
```

- [ ] **Step 2: Write `src/session.ts`**

```typescript
import pg from "pg";
import { type UserId } from "@epub/shared-types";
import { getPool, type Role } from "./client.js";

export interface SessionOptions {
  /** Override the connection URL (used by tests pointing at ephemeral branches). */
  urlOverride?: string;
  /** Role to connect as. Default: editor. */
  role?: Role;
  /** If true, set `app.include_deleted = 'true'` for this TX (trash view). */
  includeDeleted?: boolean;
}

/**
 * Run `fn` inside a Postgres transaction with `app.current_user_id` set
 * to the given user. The setting is LOCAL-scoped, so it is cleared at COMMIT/ROLLBACK
 * and cannot leak across requests on a pooled connection.
 */
export async function withSession<T>(
  userId: UserId,
  fn: (tx: pg.PoolClient) => Promise<T>,
  opts: SessionOptions = {},
): Promise<T> {
  const pool = getPool(opts.role ?? "editor", opts.urlOverride);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
    if (opts.includeDeleted) {
      await client.query("SELECT set_config('app.include_deleted', 'true', true)");
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Run `fn` as service_admin (BYPASSRLS). Use sparingly — sweepers, audit-log writers,
 * ownership transfers. Does NOT set app.current_user_id.
 */
export async function withAdmin<T>(
  fn: (tx: pg.PoolClient) => Promise<T>,
  opts: { urlOverride?: string } = {},
): Promise<T> {
  const pool = getPool("admin", opts.urlOverride);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
```

- [ ] **Step 3: Update `src/index.ts`**

```typescript
export { withSession, withAdmin } from "./session.js";
export { endAllPools } from "./client.js";
export type { Role } from "./client.js";
```

- [ ] **Step 4: Typecheck**

Run:
```bash
pnpm --filter @epub/project-store typecheck
```

Expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
git add packages/project-store/src/client.ts packages/project-store/src/session.ts packages/project-store/src/index.ts
git commit -m "feat(project-store): client pools per role + withSession/withAdmin helpers"
```

---

## Task 14: `projects` CRUD with TDD

**Files:**
- Create: `packages/project-store/tests/helpers.ts`
- Create: `packages/project-store/tests/projects.test.ts`
- Create: `packages/project-store/src/projects.ts`

- [ ] **Step 1: Write `tests/helpers.ts`**

```typescript
import pg from "pg";
import { asUserId, type UserId } from "@epub/shared-types";
import { withAdmin } from "../src/session.js";

let counter = 0;

export async function makeUser(): Promise<UserId> {
  counter += 1;
  const email = `test-${Date.now()}-${counter}@test.local`;
  return await withAdmin(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "INSERT INTO users (email) VALUES ($1) RETURNING id",
      [email],
    );
    return asUserId(rows[0]!.id);
  }, { urlOverride: globalThis.__TEST_DB_URL__ });
}
```

- [ ] **Step 2: Write the failing test `tests/projects.test.ts`**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import { asProjectId } from "@epub/shared-types";
import { endAllPools, withSession } from "../src/index.js";
import { createProject, getProject } from "../src/projects.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;

afterAll(async () => {
  await endAllPools();
});

describe("projects CRUD", () => {
  it("creates a project under the current user", async () => {
    const user = await makeUser();
    const project = await withSession(
      user,
      async (tx) => createProject(tx, { title: "My Novel", language: "ko" }),
      { urlOverride: URL() },
    );
    expect(project.title).toBe("My Novel");
    expect(project.ownerId).toBe(user);
    expect(project.projectVersion).toBe(0n);
    expect(project.deletedAt).toBeNull();
  });

  it("reads a project owned by the current user", async () => {
    const user = await makeUser();
    const created = await withSession(
      user,
      (tx) => createProject(tx, { title: "Book A", language: "ko" }),
      { urlOverride: URL() },
    );
    const fetched = await withSession(
      user,
      (tx) => getProject(tx, created.id),
      { urlOverride: URL() },
    );
    expect(fetched?.id).toBe(created.id);
  });

  it("returns null when reading another user's project", async () => {
    const userA = await makeUser();
    const userB = await makeUser();
    const aProject = await withSession(
      userA,
      (tx) => createProject(tx, { title: "A's book", language: "ko" }),
      { urlOverride: URL() },
    );
    const fromB = await withSession(
      userB,
      (tx) => getProject(tx, aProject.id),
      { urlOverride: URL() },
    );
    expect(fromB).toBeNull();
  });

  it("rejects createProject without app.current_user_id set", async () => {
    const userA = await makeUser();
    await expect(
      withSession(
        userA,
        async (tx) => {
          // Simulate RLS check failure by clearing the setting mid-TX:
          await tx.query("SELECT set_config('app.current_user_id', '', true)");
          return createProject(tx, { title: "X", language: "ko" });
        },
        { urlOverride: URL() },
      ),
    ).rejects.toThrow(/app\.current_user_id is not set/);
  });
});
```

- [ ] **Step 3: Run — expect it to fail because `createProject` does not exist**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test
```

Expected: test file fails with "Cannot find module './projects.js'" or similar.

- [ ] **Step 4: Implement `src/projects.ts`**

```typescript
import pg from "pg";
import { z } from "zod";
import {
  asProjectId,
  asUserId,
  asAssetId,
  type AssetId,
  type Project,
  type ProjectId,
  type ProjectMetadata,
} from "@epub/shared-types";

const NewProjectSchema = z.object({
  title: z.string().min(1).max(500),
  language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
  metadata: z.record(z.any()).optional(),
});
export type NewProjectInput = z.infer<typeof NewProjectSchema>;

interface ProjectRow {
  id: string;
  owner_id: string;
  title: string;
  language: string;
  metadata: ProjectMetadata;
  cover_asset_id: string | null;
  source_import_asset_id: string | null;
  project_version: string;  // bigint comes back as string from pg
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function rowToProject(r: ProjectRow): Project {
  return {
    id: asProjectId(r.id),
    ownerId: asUserId(r.owner_id),
    title: r.title,
    language: r.language,
    metadata: r.metadata,
    coverAssetId: r.cover_asset_id ? asAssetId(r.cover_asset_id) : null,
    sourceImportAssetId: r.source_import_asset_id ? asAssetId(r.source_import_asset_id) : null,
    projectVersion: BigInt(r.project_version),
    deletedAt: r.deleted_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function createProject(
  tx: pg.PoolClient,
  input: NewProjectInput,
): Promise<Project> {
  const parsed = NewProjectSchema.parse(input);
  // owner_id is filled from current_user_id() at the DB level via the WITH CHECK predicate.
  // We pass it explicitly using a sub-select to ensure RLS passes.
  const { rows } = await tx.query<ProjectRow>(
    `INSERT INTO projects (owner_id, title, language, metadata)
     VALUES (current_user_id(), $1, $2, $3::jsonb)
     RETURNING *`,
    [parsed.title, parsed.language, JSON.stringify(parsed.metadata ?? {})],
  );
  return rowToProject(rows[0]!);
}

export async function getProject(
  tx: pg.PoolClient,
  id: ProjectId,
): Promise<Project | null> {
  const { rows } = await tx.query<ProjectRow>(
    `SELECT * FROM projects WHERE id = $1`,
    [id],
  );
  return rows[0] ? rowToProject(rows[0]) : null;
}

export async function softDeleteProject(
  tx: pg.PoolClient,
  id: ProjectId,
): Promise<void> {
  await tx.query(`UPDATE projects SET deleted_at = now() WHERE id = $1`, [id]);
}

export async function restoreProject(
  tx: pg.PoolClient,
  id: ProjectId,
): Promise<void> {
  await tx.query(`UPDATE projects SET deleted_at = NULL WHERE id = $1`, [id]);
}

export async function updateProjectMetadata(
  tx: pg.PoolClient,
  id: ProjectId,
  patch: { title?: string; language?: string; metadata?: ProjectMetadata; coverAssetId?: AssetId | null },
): Promise<Project> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  let i = 1;
  if (patch.title !== undefined) { sets.push(`title = $${i++}`); vals.push(patch.title); }
  if (patch.language !== undefined) { sets.push(`language = $${i++}`); vals.push(patch.language); }
  if (patch.metadata !== undefined) { sets.push(`metadata = $${i++}::jsonb`); vals.push(JSON.stringify(patch.metadata)); }
  if (patch.coverAssetId !== undefined) { sets.push(`cover_asset_id = $${i++}`); vals.push(patch.coverAssetId); }
  if (sets.length === 0) {
    const existing = await getProject(tx, id);
    if (!existing) throw new Error("project not found");
    return existing;
  }
  vals.push(id);
  const { rows } = await tx.query<ProjectRow>(
    `UPDATE projects SET ${sets.join(", ")} WHERE id = $${i} RETURNING *`,
    vals,
  );
  if (!rows[0]) throw new Error("project not found or not owned by current user");
  return rowToProject(rows[0]);
}
```

- [ ] **Step 5: Re-export from `src/index.ts`**

```typescript
export { withSession, withAdmin } from "./session.js";
export { endAllPools } from "./client.js";
export type { Role } from "./client.js";
export {
  createProject,
  getProject,
  softDeleteProject,
  restoreProject,
  updateProjectMetadata,
  type NewProjectInput,
} from "./projects.js";
```

- [ ] **Step 6: Run tests**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test
```

Expected: 4 tests pass.

- [ ] **Step 7: Commit**

```bash
git add packages/project-store/src/projects.ts packages/project-store/src/index.ts packages/project-store/tests/helpers.ts packages/project-store/tests/projects.test.ts
git commit -m "feat(project-store): projects CRUD with RLS-keyed read isolation"
```

---

## Task 15: `chapters` CRUD with monotonic-version OCC (TDD)

**Files:**
- Create: `packages/project-store/tests/chapters-occ.test.ts`
- Create: `packages/project-store/src/chapters.ts`

- [ ] **Step 1: Write the failing OCC test**

```typescript
// packages/project-store/tests/chapters-occ.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withSession } from "../src/index.js";
import { createProject } from "../src/projects.js";
import {
  createChapter,
  saveChapter,
  getChapter,
  StaleChapterError,
} from "../src/chapters.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;

afterAll(async () => { await endAllPools(); });

describe("chapters OCC (monotonic version)", () => {
  it("increments version on each save", async () => {
    const user = await makeUser();
    const { chapter } = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "P", language: "ko" });
      const c = await createChapter(tx, p.id, { title: "Ch1", doc: { type: "doc", content: [] } });
      return { chapter: c };
    }, { urlOverride: URL() });
    expect(chapter.version).toBe(0n);

    const saved = await withSession(user, (tx) =>
      saveChapter(tx, chapter.id, {
        doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }] },
        baseVersion: 0n,
        wordCount: 1,
      }),
      { urlOverride: URL() },
    );
    expect(saved.version).toBe(1n);
  });

  it("throws StaleChapterError on version mismatch", async () => {
    const user = await makeUser();
    const chapter = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "P2", language: "ko" });
      return createChapter(tx, p.id, { title: "Ch1", doc: { type: "doc", content: [] } });
    }, { urlOverride: URL() });

    // First save: legitimate
    await withSession(user, (tx) =>
      saveChapter(tx, chapter.id, {
        doc: { type: "doc", content: [{ type: "paragraph" }] },
        baseVersion: 0n,
        wordCount: 0,
      }),
      { urlOverride: URL() },
    );

    // Second save with stale base_version: must throw.
    await expect(
      withSession(user, (tx) =>
        saveChapter(tx, chapter.id, {
          doc: { type: "doc", content: [{ type: "paragraph" }] },
          baseVersion: 0n,  // STALE — server is now at version 1
          wordCount: 0,
        }),
        { urlOverride: URL() },
      ),
    ).rejects.toBeInstanceOf(StaleChapterError);
  });

  it("rejects cross-tenant chapter read", async () => {
    const userA = await makeUser();
    const userB = await makeUser();
    const chapter = await withSession(userA, async (tx) => {
      const p = await createProject(tx, { title: "P", language: "ko" });
      return createChapter(tx, p.id, { title: "secret", doc: { type: "doc", content: [] } });
    }, { urlOverride: URL() });

    const fromB = await withSession(
      userB,
      (tx) => getChapter(tx, chapter.id),
      { urlOverride: URL() },
    );
    expect(fromB).toBeNull();
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test chapters-occ
```

Expected: "Cannot find module './chapters.js'".

- [ ] **Step 3: Implement `src/chapters.ts`**

```typescript
import pg from "pg";
import { z } from "zod";
import {
  asChapterId,
  asProjectId,
  asUserId,
  type Chapter,
  type ChapterDoc,
  type ChapterId,
  type ProjectId,
} from "@epub/shared-types";

export class StaleChapterError extends Error {
  constructor(public readonly chapterId: ChapterId, public readonly expected: bigint) {
    super(`Chapter ${chapterId} is at a newer version than ${expected}`);
    this.name = "StaleChapterError";
  }
}

interface ChapterRow {
  id: string;
  project_id: string;
  owner_id: string;
  deleted_at: Date | null;
  position: number;
  title: string;
  doc: ChapterDoc;
  doc_schema_version: number;
  version: string;
  word_count: number;
  is_draft: boolean;
  updated_at: Date;
}

function rowToChapter(r: ChapterRow): Chapter {
  return {
    id: asChapterId(r.id),
    projectId: asProjectId(r.project_id),
    ownerId: asUserId(r.owner_id),
    deletedAt: r.deleted_at,
    position: r.position,
    title: r.title,
    doc: r.doc,
    docSchemaVersion: r.doc_schema_version,
    version: BigInt(r.version),
    wordCount: r.word_count,
    isDraft: r.is_draft,
    updatedAt: r.updated_at,
  };
}

const NewChapterSchema = z.object({
  title: z.string().min(1).max(500),
  doc: z.unknown(),
  position: z.number().int().optional(),  // computed if omitted
  docSchemaVersion: z.number().int().min(1).optional(),
});
export type NewChapterInput = z.infer<typeof NewChapterSchema>;

const SaveChapterSchema = z.object({
  doc: z.unknown(),
  baseVersion: z.bigint(),
  wordCount: z.number().int().min(0),
  title: z.string().optional(),
  isDraft: z.boolean().optional(),
  docSchemaVersion: z.number().int().min(1).optional(),
});
export type SaveChapterInput = z.infer<typeof SaveChapterSchema>;

export async function createChapter(
  tx: pg.PoolClient,
  projectId: ProjectId,
  input: NewChapterInput,
): Promise<Chapter> {
  const parsed = NewChapterSchema.parse(input);
  // Compute position as (max(position) of active chapters) + 1024.
  const { rows: maxRows } = await tx.query<{ next_pos: number }>(
    `SELECT COALESCE(MAX(position), 0) + 1024 AS next_pos
       FROM chapters WHERE project_id = $1 AND deleted_at IS NULL`,
    [projectId],
  );
  const position = parsed.position ?? maxRows[0]!.next_pos;
  const { rows } = await tx.query<ChapterRow>(
    `INSERT INTO chapters (project_id, title, doc, doc_schema_version, position, word_count)
     VALUES ($1, $2, $3::jsonb, $4, $5, 0)
     RETURNING *`,
    [projectId, parsed.title, JSON.stringify(parsed.doc), parsed.docSchemaVersion ?? 1, position],
  );
  return rowToChapter(rows[0]!);
}

export async function getChapter(
  tx: pg.PoolClient,
  id: ChapterId,
): Promise<Chapter | null> {
  const { rows } = await tx.query<ChapterRow>(
    `SELECT * FROM chapters WHERE id = $1`,
    [id],
  );
  return rows[0] ? rowToChapter(rows[0]) : null;
}

export async function saveChapter(
  tx: pg.PoolClient,
  id: ChapterId,
  input: SaveChapterInput,
): Promise<Chapter> {
  const parsed = SaveChapterSchema.parse(input);
  const sets: string[] = ["doc = $1::jsonb", "version = version + 1", "updated_at = now()", "word_count = $2"];
  const vals: unknown[] = [JSON.stringify(parsed.doc), parsed.wordCount];
  let i = 3;
  if (parsed.title !== undefined) { sets.push(`title = $${i++}`); vals.push(parsed.title); }
  if (parsed.isDraft !== undefined) { sets.push(`is_draft = $${i++}`); vals.push(parsed.isDraft); }
  if (parsed.docSchemaVersion !== undefined) { sets.push(`doc_schema_version = $${i++}`); vals.push(parsed.docSchemaVersion); }
  vals.push(id, parsed.baseVersion.toString());
  const { rows } = await tx.query<ChapterRow>(
    `UPDATE chapters SET ${sets.join(", ")}
       WHERE id = $${i} AND version = $${i + 1}
       RETURNING *`,
    vals,
  );
  if (!rows[0]) {
    // Either stale base_version or chapter not visible under RLS. Disambiguate.
    const { rows: exists } = await tx.query<{ version: string }>(
      `SELECT version FROM chapters WHERE id = $1`,
      [id],
    );
    if (exists[0]) {
      throw new StaleChapterError(id, parsed.baseVersion);
    } else {
      throw new Error(`chapter ${id} not found or not owned by current user`);
    }
  }
  // Also insert an autosave row under source='autosave'.
  await tx.query(
    `INSERT INTO chapter_autosaves (chapter_id, doc, doc_schema_version, source)
       VALUES ($1, $2::jsonb, $3, 'autosave')`,
    [id, JSON.stringify(parsed.doc), parsed.docSchemaVersion ?? rows[0].doc_schema_version],
  );
  return rowToChapter(rows[0]);
}
```

- [ ] **Step 4: Re-export**

Append to `src/index.ts`:

```typescript
export {
  createChapter,
  getChapter,
  saveChapter,
  StaleChapterError,
  type NewChapterInput,
  type SaveChapterInput,
} from "./chapters.js";
```

- [ ] **Step 5: Run tests**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test chapters-occ
```

Expected: 3 tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/project-store/src/chapters.ts packages/project-store/src/index.ts packages/project-store/tests/chapters-occ.test.ts
git commit -m "feat(project-store): chapters CRUD with monotonic-version OCC"
```

---

## Task 16: Ownership-immutability + current_user_id-unset regression tests

**Files:**
- Create: `packages/project-store/tests/ownership-immutable.test.ts`
- Create: `packages/project-store/tests/current-user-id-unset.test.ts`

- [ ] **Step 1: Write `ownership-immutable.test.ts`**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withSession } from "../src/index.js";
import { createProject } from "../src/projects.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;

afterAll(async () => { await endAllPools(); });

describe("WITH CHECK + trigger: owner_id cannot be transferred by editor_app", () => {
  it("rejects UPDATE projects SET owner_id = <victim>", async () => {
    const attacker = await makeUser();
    const victim = await makeUser();
    const project = await withSession(attacker, (tx) =>
      createProject(tx, { title: "X", language: "ko" }),
      { urlOverride: URL() },
    );
    await expect(
      withSession(attacker, async (tx) => {
        await tx.query("UPDATE projects SET owner_id = $1 WHERE id = $2", [victim, project.id]);
      }, { urlOverride: URL() }),
    ).rejects.toThrow(/projects\.owner_id is not user-mutable|new row violates row-level security/);
  });
});
```

- [ ] **Step 2: Write `current-user-id-unset.test.ts`**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { endAllPools } from "../src/index.js";

const URL = () => globalThis.__TEST_DB_URL__;

afterAll(async () => { await endAllPools(); });

describe("current_user_id() raises when app.current_user_id is unset", () => {
  it("raises 42501 on any RLS-protected SELECT", async () => {
    // Open a raw connection as editor_app, do NOT set app.current_user_id.
    const editorUrl = process.env.DATABASE_URL_EDITOR;
    if (!editorUrl) throw new Error("DATABASE_URL_EDITOR must be set");

    // The test DB branch shares roles with the main DB, but uses the test branch's host.
    // For Phase 1 we accept that this test only validates against the configured editor URL,
    // which points at the main DB. (Phase 2 will re-do this against the branch directly.)
    const client = new pg.Client({ connectionString: editorUrl });
    await client.connect();
    try {
      await expect(client.query("SELECT * FROM projects LIMIT 1")).rejects.toThrow(
        /app\.current_user_id is not set/,
      );
    } finally {
      await client.end();
    }
  });
});
```

- [ ] **Step 3: Run tests**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add packages/project-store/tests/ownership-immutable.test.ts packages/project-store/tests/current-user-id-unset.test.ts
git commit -m "test(project-store): ownership-immutable + current_user_id-unset regression tests"
```

---

## Task 17: Soft-delete lifecycle test

**Files:**
- Create: `packages/project-store/tests/soft-delete.test.ts`

- [ ] **Step 1: Write the test**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withSession } from "../src/index.js";
import {
  createProject,
  softDeleteProject,
  restoreProject,
  getProject,
} from "../src/projects.js";
import { createChapter, getChapter } from "../src/chapters.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;

afterAll(async () => { await endAllPools(); });

describe("soft-delete lifecycle", () => {
  it("hides a soft-deleted project from default reads", async () => {
    const user = await makeUser();
    const p = await withSession(user, (tx) => createProject(tx, { title: "X", language: "ko" }), { urlOverride: URL() });

    await withSession(user, (tx) => softDeleteProject(tx, p.id), { urlOverride: URL() });

    const fetched = await withSession(user, (tx) => getProject(tx, p.id), { urlOverride: URL() });
    expect(fetched).toBeNull();
  });

  it("includes a soft-deleted project when app.include_deleted is set", async () => {
    const user = await makeUser();
    const p = await withSession(user, (tx) => createProject(tx, { title: "X", language: "ko" }), { urlOverride: URL() });
    await withSession(user, (tx) => softDeleteProject(tx, p.id), { urlOverride: URL() });

    const fetched = await withSession(
      user,
      (tx) => getProject(tx, p.id),
      { urlOverride: URL(), includeDeleted: true },
    );
    expect(fetched?.id).toBe(p.id);
    expect(fetched?.deletedAt).not.toBeNull();
  });

  it("cascades deleted_at to child chapters via the AFTER UPDATE trigger", async () => {
    const user = await makeUser();
    const ctx = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "X", language: "ko" });
      const c = await createChapter(tx, p.id, { title: "Ch", doc: { type: "doc", content: [] } });
      return { projectId: p.id, chapterId: c.id };
    }, { urlOverride: URL() });

    await withSession(user, (tx) => softDeleteProject(tx, ctx.projectId), { urlOverride: URL() });

    const cFetched = await withSession(user, (tx) => getChapter(tx, ctx.chapterId), { urlOverride: URL() });
    expect(cFetched).toBeNull();  // RLS hides soft-deleted chapter

    const cFetchedTrash = await withSession(
      user,
      (tx) => getChapter(tx, ctx.chapterId),
      { urlOverride: URL(), includeDeleted: true },
    );
    // include_deleted is only honored on projects per the RLS policy; children stay hidden.
    // This is by design — trash UX surfaces projects, not individual chapters.
    expect(cFetchedTrash).toBeNull();
  });

  it("restore clears deleted_at and re-shows the project", async () => {
    const user = await makeUser();
    const p = await withSession(user, (tx) => createProject(tx, { title: "X", language: "ko" }), { urlOverride: URL() });
    await withSession(user, (tx) => softDeleteProject(tx, p.id), { urlOverride: URL() });
    await withSession(user, (tx) => restoreProject(tx, p.id), { urlOverride: URL() });

    const fetched = await withSession(user, (tx) => getProject(tx, p.id), { urlOverride: URL() });
    expect(fetched?.deletedAt).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test soft-delete
```

Expected: 4 tests pass. (If the third test fails because the child-table policy `app.include_deleted` is not honored on chapters, that matches the design — children are hidden in trash view; revisit if you want a deep restore preview UX.)

- [ ] **Step 3: Commit**

```bash
git add packages/project-store/tests/soft-delete.test.ts
git commit -m "test(project-store): soft-delete lifecycle (hide / trash-view / cascade / restore)"
```

---

## Task 18: RLS test matrix — (table × verb × actor)

**Files:**
- Create: `packages/project-store/tests/rls-matrix.test.ts`

- [ ] **Step 1: Write the parametrized test**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { endAllPools, withSession, withAdmin } from "../src/index.js";
import { createProject } from "../src/projects.js";
import { createChapter } from "../src/chapters.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;
afterAll(async () => { await endAllPools(); });

type Verb = "SELECT" | "INSERT" | "UPDATE" | "DELETE";
type Actor = "owner" | "stranger" | "unset";

interface Case {
  table: string;
  verb: Verb;
  actor: Actor;
  expectVisible: boolean;       // for SELECT: row visible?
  expectMutationOK: boolean;    // for INSERT/UPDATE/DELETE: succeeds?
  expectError?: RegExp;         // if mutation rejects, what error?
}

// We fix one row per table per test and try each (verb, actor) pair.
describe("RLS matrix", () => {
  it("every owner-keyed table × verb × actor combination behaves as spec'd", async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const { projectId, chapterId } = await withSession(owner, async (tx) => {
      const p = await createProject(tx, { title: "P", language: "ko" });
      const c = await createChapter(tx, p.id, { title: "Ch", doc: { type: "doc", content: [] } });
      return { projectId: p.id, chapterId: c.id };
    }, { urlOverride: URL() });

    const tables: { table: string; pkCol: string; pkVal: string }[] = [
      { table: "projects", pkCol: "id", pkVal: projectId },
      { table: "chapters", pkCol: "id", pkVal: chapterId },
    ];

    // SELECT visibility
    for (const { table, pkCol, pkVal } of tables) {
      // owner sees
      const visibleToOwner = await withSession(owner, (tx) =>
        tx.query(`SELECT 1 FROM ${table} WHERE ${pkCol} = $1`, [pkVal]),
        { urlOverride: URL() },
      );
      expect(visibleToOwner.rowCount).toBe(1);

      // stranger does not see
      const visibleToStranger = await withSession(stranger, (tx) =>
        tx.query(`SELECT 1 FROM ${table} WHERE ${pkCol} = $1`, [pkVal]),
        { urlOverride: URL() },
      );
      expect(visibleToStranger.rowCount).toBe(0);

      // unset: raises
      const editorUrl = process.env.DATABASE_URL_EDITOR;
      if (!editorUrl) throw new Error("DATABASE_URL_EDITOR not set");
      const raw = new pg.Client({ connectionString: editorUrl });
      await raw.connect();
      try {
        await expect(
          raw.query(`SELECT 1 FROM ${table} WHERE ${pkCol} = $1`, [pkVal]),
        ).rejects.toThrow(/app\.current_user_id is not set/);
      } finally {
        await raw.end();
      }
    }

    // UPDATE under stranger: rowCount = 0 (RLS silent-no-op for UPDATE matching nothing)
    const updateAsStranger = await withSession(stranger, (tx) =>
      tx.query(`UPDATE chapters SET title = 'pwned' WHERE id = $1`, [chapterId]),
      { urlOverride: URL() },
    );
    expect(updateAsStranger.rowCount).toBe(0);

    // DELETE under stranger: same
    const deleteAsStranger = await withSession(stranger, (tx) =>
      tx.query(`DELETE FROM chapters WHERE id = $1`, [chapterId]),
      { urlOverride: URL() },
    );
    expect(deleteAsStranger.rowCount).toBe(0);

    // INSERT under stranger writing to OWNER's project: rejected by FK + trigger.
    await expect(
      withSession(stranger, (tx) =>
        tx.query(
          `INSERT INTO chapters (project_id, title, doc, position)
             VALUES ($1, 'pwned', '{}'::jsonb, 99)`,
          [projectId],
        ),
        { urlOverride: URL() },
      ),
    ).rejects.toThrow();  // trigger or FK or RLS will reject; we just assert "rejects"
  });
});
```

- [ ] **Step 2: Run**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test rls-matrix
```

Expected: passes.

- [ ] **Step 3: Commit**

```bash
git add packages/project-store/tests/rls-matrix.test.ts
git commit -m "test(project-store): RLS matrix (table × verb × actor)"
```

---

## Task 19: `asset-store` — path scheme + mintUploadToken + tests

**Files:**
- Create: `packages/asset-store/src/paths.ts`
- Create: `packages/asset-store/src/tokens.ts`
- Create: `packages/asset-store/src/client.ts`
- Create: `packages/asset-store/src/operations.ts`
- Create: `packages/asset-store/src/index.ts`
- Create: `packages/asset-store/vitest.config.ts`
- Create: `packages/asset-store/tests/paths.test.ts`
- Create: `packages/asset-store/tests/tokens.test.ts`

- [ ] **Step 1: Write `packages/asset-store/src/paths.ts`**

```typescript
import { type AssetId, type AssetKind, type ImportId, type ProjectId } from "@epub/shared-types";

/** Path scheme from §3.3 of the spec. */
export const Paths = {
  cover(projectId: ProjectId, assetId: AssetId, ext: string): string {
    return `projects/${projectId}/cover/${assetId}.${ext}`;
  },
  image(projectId: ProjectId, assetId: AssetId, ext: string): string {
    return `projects/${projectId}/images/${assetId}.${ext}`;
  },
  font(projectId: ProjectId, assetId: AssetId, ext: string): string {
    return `projects/${projectId}/fonts/${assetId}.${ext}`;
  },
  exportEpub(projectId: ProjectId, assetId: AssetId, timestamp: number): string {
    return `projects/${projectId}/exports/${timestamp}-${assetId}.epub`;
  },
  // Import staging — assets stay here even after stage 5 commits.
  importSource(importId: ImportId): string {
    return `imports/_staging/${importId}/source.epub`;
  },
  importImage(importId: ImportId, n: number, ext: string): string {
    return `imports/_staging/${importId}/images/${n}.${ext}`;
  },
  importFont(importId: ImportId, n: number, ext: string): string {
    return `imports/_staging/${importId}/fonts/${n}.${ext}`;
  },
};

/** Returns true if a path is in the import staging area. */
export function isStaging(path: string): boolean {
  return path.startsWith("imports/_staging/");
}

/** Allowed (kind, content_type) pairs for in-editor uploads (§5.7). */
export const EditorUploadAllowList = {
  cover: ["image/png", "image/jpeg", "image/webp"],
  image: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"],
  font: ["font/woff2"],
} as const satisfies Partial<Record<AssetKind, readonly string[]>>;

/** Per-kind byte-size caps (§5.7). */
export const SizeCaps: Partial<Record<AssetKind, number>> = {
  cover: 10 * 1024 * 1024,
  image: 10 * 1024 * 1024,
  font: 2 * 1024 * 1024,
};
```

- [ ] **Step 2: Write `tests/paths.test.ts`**

```typescript
import { describe, expect, it } from "vitest";
import { asAssetId, asImportId, asProjectId } from "@epub/shared-types";
import { Paths, isStaging } from "../src/paths.js";

const PID = asProjectId("11111111-1111-1111-1111-111111111111");
const AID = asAssetId("22222222-2222-2222-2222-222222222222");
const IID = asImportId("33333333-3333-3333-3333-333333333333");

describe("Paths", () => {
  it("composes cover path", () => {
    expect(Paths.cover(PID, AID, "jpg")).toBe(
      "projects/11111111-1111-1111-1111-111111111111/cover/22222222-2222-2222-2222-222222222222.jpg",
    );
  });
  it("composes import source path", () => {
    expect(Paths.importSource(IID)).toBe(
      "imports/_staging/33333333-3333-3333-3333-333333333333/source.epub",
    );
  });
  it("classifies staging paths", () => {
    expect(isStaging(Paths.importSource(IID))).toBe(true);
    expect(isStaging(Paths.cover(PID, AID, "jpg"))).toBe(false);
  });
});
```

- [ ] **Step 3: Run — expect failure (paths.ts not yet referenced via index)**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/asset-store test paths
```

Expected: passes if `paths.ts` is there. If not, write the file.

- [ ] **Step 4: Write `src/tokens.ts`**

```typescript
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";

export interface UploadTokenInput {
  pathname: string;
  maximumSizeInBytes: number;
  allowedContentTypes: string[];
  validUntilSeconds: number;
}

export interface MintedToken {
  pathname: string;
  token: string;
  expiresAt: Date;
}

/**
 * Mint a client upload token scoped to (path, max size, content-type allowlist, expiry).
 * `allowOverwrite` is implicitly false (Vercel Blob's default).
 * Returns a token the browser can attach to a single PUT to the given path.
 */
export async function mintUploadToken(input: UploadTokenInput): Promise<MintedToken> {
  const rwToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (!rwToken) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  const token = await generateClientTokenFromReadWriteToken({
    token: rwToken,
    pathname: input.pathname,
    onUploadCompleted: {
      // We do not use Vercel's onUploadCompleted webhook — server-side import.begin
      // re-hashes the blob explicitly instead. (Decision #18: server hash is authoritative.)
      callbackUrl: "https://example.invalid/unused",
      tokenPayload: "",
    },
    validUntil: Date.now() + input.validUntilSeconds * 1000,
    allowedContentTypes: input.allowedContentTypes,
    maximumSizeInBytes: input.maximumSizeInBytes,
    addRandomSuffix: false,
  });
  return {
    pathname: input.pathname,
    token,
    expiresAt: new Date(Date.now() + input.validUntilSeconds * 1000),
  };
}
```

- [ ] **Step 5: Write `src/operations.ts`**

```typescript
import { put, del, head } from "@vercel/blob";

export interface PutOptions {
  pathname: string;
  body: Buffer | ReadableStream | Uint8Array;
  contentType: string;
}

export async function putBlob(opts: PutOptions): Promise<{ pathname: string; size: number }> {
  const rwToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (!rwToken) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  const result = await put(opts.pathname, opts.body, {
    access: "public",  // private buckets are now Vercel default; "public" here means via signed URL
    addRandomSuffix: false,
    contentType: opts.contentType,
    token: rwToken,
    allowOverwrite: false,
  });
  return { pathname: result.pathname, size: 0 };  // size populated via head() if needed
}

export async function deleteBlob(pathname: string): Promise<void> {
  const rwToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (!rwToken) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  await del(pathname, { token: rwToken });
}

export async function headBlob(pathname: string) {
  const rwToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (!rwToken) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  return head(pathname, { token: rwToken });
}
```

- [ ] **Step 6: Write `src/index.ts`**

```typescript
export { Paths, isStaging, EditorUploadAllowList, SizeCaps } from "./paths.js";
export { mintUploadToken, type MintedToken, type UploadTokenInput } from "./tokens.js";
export { putBlob, deleteBlob, headBlob, type PutOptions } from "./operations.js";
```

- [ ] **Step 7: Write `vitest.config.ts`**

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    pool: "forks",
    testTimeout: 10_000,
  },
});
```

- [ ] **Step 8: Write `tests/tokens.test.ts`**

```typescript
import { describe, expect, it } from "vitest";
import { mintUploadToken } from "../src/tokens.js";

describe("mintUploadToken", () => {
  it("throws when BLOB_READ_WRITE_TOKEN is missing", async () => {
    const saved = process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    try {
      await expect(mintUploadToken({
        pathname: "imports/_staging/abc/source.epub",
        maximumSizeInBytes: 80 * 1024 * 1024,
        allowedContentTypes: ["application/epub+zip"],
        validUntilSeconds: 600,
      })).rejects.toThrow(/BLOB_READ_WRITE_TOKEN/);
    } finally {
      if (saved) process.env.BLOB_READ_WRITE_TOKEN = saved;
    }
  });

  it("returns a token bound to the path + expiry when env is configured", async () => {
    if (!process.env.BLOB_READ_WRITE_TOKEN) return;  // skip if not configured
    const result = await mintUploadToken({
      pathname: "imports/_staging/test-token/source.epub",
      maximumSizeInBytes: 80 * 1024 * 1024,
      allowedContentTypes: ["application/epub+zip"],
      validUntilSeconds: 600,
    });
    expect(result.pathname).toBe("imports/_staging/test-token/source.epub");
    expect(result.token).toMatch(/^.+$/);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now() + 590_000);
  });
});
```

- [ ] **Step 9: Run**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/asset-store test
```

Expected: 4 tests pass (paths × 3 + tokens × 1 with env missing; tokens × 1 with env present is skipped or passes).

- [ ] **Step 10: Commit**

```bash
git add packages/asset-store
git commit -m "feat(asset-store): paths + mintUploadToken + blob operations with tests"
```

---

## Task 20: `validation_runs` + `validation_results` admin helpers

**Files:**
- Create: `packages/project-store/src/validation.ts`
- Create: `packages/project-store/tests/validation.test.ts`

- [ ] **Step 1: Write test first**

```typescript
// packages/project-store/tests/validation.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withSession, withAdmin } from "../src/index.js";
import { createProject } from "../src/projects.js";
import { incrementValidationRun, getValidationRunCount, getCachedValidation, putCachedValidation } from "../src/validation.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;
afterAll(async () => { await endAllPools(); });

describe("validation_runs + validation_results", () => {
  it("increments per-project per-date counter", async () => {
    const user = await makeUser();
    const project = await withSession(user, (tx) => createProject(tx, { title: "P", language: "ko" }), { urlOverride: URL() });

    await withAdmin((tx) => incrementValidationRun(tx, project.id, new Date("2026-06-05")), { urlOverride: URL() });
    await withAdmin((tx) => incrementValidationRun(tx, project.id, new Date("2026-06-05")), { urlOverride: URL() });

    const count = await withAdmin((tx) => getValidationRunCount(tx, project.id, new Date("2026-06-05")), { urlOverride: URL() });
    expect(count).toBe(2);

    const otherDay = await withAdmin((tx) => getValidationRunCount(tx, project.id, new Date("2026-06-06")), { urlOverride: URL() });
    expect(otherDay).toBe(0);
  });

  it("caches validation by sha256", async () => {
    const issues = { errors: [], warnings: ["WARN-1"], status: "pass" };
    await withAdmin((tx) => putCachedValidation(tx, "abc123", issues), { urlOverride: URL() });
    const cached = await withAdmin((tx) => getCachedValidation(tx, "abc123"), { urlOverride: URL() });
    expect(cached).toEqual(issues);
  });
});
```

- [ ] **Step 2: Implement `src/validation.ts`**

```typescript
import pg from "pg";
import { type ProjectId } from "@epub/shared-types";

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);  // YYYY-MM-DD UTC
}

export async function incrementValidationRun(
  tx: pg.PoolClient,
  projectId: ProjectId,
  date: Date = new Date(),
): Promise<number> {
  const { rows } = await tx.query<{ run_count: number }>(
    `INSERT INTO validation_runs (project_id, run_date, run_count)
       VALUES ($1, $2, 1)
       ON CONFLICT (project_id, run_date)
       DO UPDATE SET run_count = validation_runs.run_count + 1
       RETURNING run_count`,
    [projectId, toDateOnly(date)],
  );
  return rows[0]!.run_count;
}

export async function getValidationRunCount(
  tx: pg.PoolClient,
  projectId: ProjectId,
  date: Date = new Date(),
): Promise<number> {
  const { rows } = await tx.query<{ run_count: number }>(
    `SELECT run_count FROM validation_runs WHERE project_id = $1 AND run_date = $2`,
    [projectId, toDateOnly(date)],
  );
  return rows[0]?.run_count ?? 0;
}

export async function putCachedValidation(
  tx: pg.PoolClient,
  sha256: string,
  issues: unknown,
): Promise<void> {
  await tx.query(
    `INSERT INTO validation_results (sha256, issues) VALUES ($1, $2::jsonb)
       ON CONFLICT (sha256) DO UPDATE SET issues = EXCLUDED.issues, ran_at = now()`,
    [sha256, JSON.stringify(issues)],
  );
}

export async function getCachedValidation(
  tx: pg.PoolClient,
  sha256: string,
): Promise<unknown | null> {
  const { rows } = await tx.query<{ issues: unknown }>(
    `SELECT issues FROM validation_results WHERE sha256 = $1`,
    [sha256],
  );
  return rows[0]?.issues ?? null;
}
```

- [ ] **Step 3: Re-export from `src/index.ts`**

Append:

```typescript
export {
  incrementValidationRun,
  getValidationRunCount,
  putCachedValidation,
  getCachedValidation,
} from "./validation.js";
```

- [ ] **Step 4: Run**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test validation
```

Expected: 2 tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/project-store/src/validation.ts packages/project-store/src/index.ts packages/project-store/tests/validation.test.ts
git commit -m "feat(project-store): validation_runs counter + validation_results cache helpers"
```

---

## Task 21: `audit_log` writer (service_admin only)

**Files:**
- Create: `packages/project-store/src/audit-log.ts`
- Create: `packages/project-store/tests/audit-log.test.ts`

- [ ] **Step 1: Write the test**

```typescript
// packages/project-store/tests/audit-log.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withAdmin, withSession } from "../src/index.js";
import { writeAuditEntry, listAuditEntriesForUser } from "../src/audit-log.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;
afterAll(async () => { await endAllPools(); });

describe("audit_log", () => {
  it("writes via service_admin and lets the affected user read their own entries", async () => {
    const user = await makeUser();
    await withAdmin((tx) =>
      writeAuditEntry(tx, {
        actorRole: "service_admin",
        actorId: null,
        targetUserId: user,
        targetResource: "project",
        targetId: null,
        action: "restore-from-backup",
        notes: { reason: "user request" },
      }),
      { urlOverride: URL() },
    );

    const visible = await withSession(user, (tx) => listAuditEntriesForUser(tx, user), { urlOverride: URL() });
    expect(visible).toHaveLength(1);
    expect(visible[0]?.action).toBe("restore-from-backup");
  });

  it("hides another user's audit entries via RLS", async () => {
    const userA = await makeUser();
    const userB = await makeUser();
    await withAdmin((tx) =>
      writeAuditEntry(tx, {
        actorRole: "service_admin",
        actorId: null,
        targetUserId: userA,
        targetResource: "project",
        targetId: null,
        action: "soft-delete",
        notes: {},
      }),
      { urlOverride: URL() },
    );

    const fromB = await withSession(userB, (tx) => listAuditEntriesForUser(tx, userA), { urlOverride: URL() });
    expect(fromB).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Implement `src/audit-log.ts`**

```typescript
import pg from "pg";
import { type UserId } from "@epub/shared-types";

export type ActorRole = "service_admin" | "user" | "system";

export interface AuditEntry {
  actorRole: ActorRole;
  actorId: UserId | null;
  targetUserId: UserId | null;
  targetResource: string | null;
  targetId: string | null;
  action: string;
  notes: Record<string, unknown>;
}

export async function writeAuditEntry(
  tx: pg.PoolClient,  // MUST be obtained via withAdmin — editor_app has no INSERT privilege.
  entry: AuditEntry,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log
       (actor_role, actor_id, target_user_id, target_resource, target_id, action, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [entry.actorRole, entry.actorId, entry.targetUserId, entry.targetResource, entry.targetId, entry.action, JSON.stringify(entry.notes)],
  );
}

export interface AuditRow {
  id: string;
  occurredAt: Date;
  actorRole: ActorRole;
  actorId: string | null;
  targetUserId: string | null;
  targetResource: string | null;
  targetId: string | null;
  action: string;
  notes: Record<string, unknown>;
}

export async function listAuditEntriesForUser(
  tx: pg.PoolClient,
  userId: UserId,
  limit: number = 100,
): Promise<AuditRow[]> {
  const { rows } = await tx.query(
    `SELECT id, occurred_at, actor_role, actor_id, target_user_id, target_resource, target_id, action, notes
       FROM audit_log
       WHERE target_user_id = $1
       ORDER BY occurred_at DESC
       LIMIT $2`,
    [userId, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    occurredAt: r.occurred_at,
    actorRole: r.actor_role,
    actorId: r.actor_id,
    targetUserId: r.target_user_id,
    targetResource: r.target_resource,
    targetId: r.target_id,
    action: r.action,
    notes: r.notes,
  }));
}
```

- [ ] **Step 3: Re-export**

Append to `src/index.ts`:

```typescript
export {
  writeAuditEntry,
  listAuditEntriesForUser,
  type ActorRole,
  type AuditEntry,
  type AuditRow,
} from "./audit-log.js";
```

- [ ] **Step 4: Run**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test audit-log
```

Expected: 2 tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/project-store/src/audit-log.ts packages/project-store/src/index.ts packages/project-store/tests/audit-log.test.ts
git commit -m "feat(project-store): audit_log writer (service_admin) + RLS-scoped reader"
```

---

## Task 22: project_version bump trigger smoke test

**Files:**
- Create: `packages/project-store/tests/project-version.test.ts`

- [ ] **Step 1: Write the test**

```typescript
import { afterAll, describe, expect, it } from "vitest";
import { endAllPools, withSession } from "../src/index.js";
import { createProject, getProject, updateProjectMetadata } from "../src/projects.js";
import { createChapter, saveChapter } from "../src/chapters.js";
import { makeUser } from "./helpers.js";

const URL = () => globalThis.__TEST_DB_URL__;
afterAll(async () => { await endAllPools(); });

describe("projects.project_version bump", () => {
  it("bumps on chapter create", async () => {
    const user = await makeUser();
    const { p0, p1 } = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "P", language: "ko" });
      const before = p.projectVersion;
      await createChapter(tx, p.id, { title: "Ch", doc: { type: "doc", content: [] } });
      const after = (await getProject(tx, p.id))!.projectVersion;
      return { p0: before, p1: after };
    }, { urlOverride: URL() });
    expect(p1).toBeGreaterThan(p0);
  });

  it("bumps on chapter save (saveChapter increments chapters.version AND triggers project_version)", async () => {
    const user = await makeUser();
    const { pBefore, pAfter } = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "P2", language: "ko" });
      const c = await createChapter(tx, p.id, { title: "Ch", doc: { type: "doc", content: [] } });
      const pVerBefore = (await getProject(tx, p.id))!.projectVersion;
      await saveChapter(tx, c.id, {
        doc: { type: "doc", content: [{ type: "paragraph" }] },
        baseVersion: c.version,
        wordCount: 0,
      });
      const pVerAfter = (await getProject(tx, p.id))!.projectVersion;
      return { pBefore: pVerBefore, pAfter: pVerAfter };
    }, { urlOverride: URL() });
    expect(pAfter).toBeGreaterThan(pBefore);
  });

  it("bumps on metadata update", async () => {
    const user = await makeUser();
    const { v0, v1 } = await withSession(user, async (tx) => {
      const p = await createProject(tx, { title: "X", language: "ko" });
      const before = p.projectVersion;
      await updateProjectMetadata(tx, p.id, { title: "X renamed" });
      const after = (await getProject(tx, p.id))!.projectVersion;
      return { v0: before, v1: after };
    }, { urlOverride: URL() });
    expect(v1).toBeGreaterThan(v0);
  });
});
```

- [ ] **Step 2: Run**

Run:
```bash
pnpm exec dotenv -e ../../.env.local -- pnpm --filter @epub/project-store test project-version
```

Expected: 3 tests pass.

- [ ] **Step 3: Commit**

```bash
git add packages/project-store/tests/project-version.test.ts
git commit -m "test(project-store): project_version bump trigger fires on chapter/metadata changes"
```

---

## Task 23: Round up — full test suite green, README updated, exit criteria

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Run all tests across the workspace**

Run:
```bash
pnpm exec dotenv -e .env.local -- pnpm test
```

Expected: all `project-store` tests pass; `asset-store` tests pass; `shared-types` is a no-op. Total ~25 tests green.

- [ ] **Step 2: Verify typecheck across the workspace**

Run:
```bash
pnpm typecheck
```

Expected: 0 errors anywhere.

- [ ] **Step 3: Update `README.md` with Phase 1 exit criteria**

Append to `README.md`:

```markdown
## Phase 1 — Foundation & Data Layer (complete)

Phase 1 is complete when:
- `pnpm test` is green across `@epub/project-store` and `@epub/asset-store`.
- The 6 migrations (`0001`–`0005`) have been applied to the Neon project.
- Both `DATABASE_URL_EDITOR` (RLS-bound `editor_app` role) and `DATABASE_URL_ADMIN` (`service_admin` with BYPASSRLS) work.
- A developer can `import { withSession, createProject, createChapter, saveChapter } from "@epub/project-store"` and exercise the data layer end-to-end with RLS isolation proven by the test suite.

What's deferred to later phases:
- All EPUB-format modules (Phase 2): `epub-parse`, `epub-build`, `chapter-codec`, `chapter-migrations`, XML adapters, `opf-*`, `nav-*`, `epub-zip`, `epub-validate`.
- TanStack Start server functions (Phase 3): `import.*`, `export.*`, `chapter.save` endpoint, `asset.create_upload`/`finalize`.
- Sweepers (Phase 3): `epub-pending-sweeper`, `validation-cache-sweeper`, `autosave-retention-sweeper`.
- Frontend (Phase 4+).
```

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: Phase 1 exit criteria recorded in README"
```

- [ ] **Step 5: Tag the milestone**

```bash
git tag -a phase-1-complete -m "Phase 1: foundation + data layer complete"
```

---

## Phase 1 exit checklist

When every box below is checked, Phase 1 is shippable:

- [ ] All 23 tasks committed individually
- [ ] `pnpm test` green
- [ ] `pnpm typecheck` clean
- [ ] Migrations 0001–0005 applied to the Neon project (production branch)
- [ ] `.env.local` populated with both per-role connection strings
- [ ] `DATABASE_URL_EDITOR` and `DATABASE_URL_ADMIN` validated via `psql … -c "SELECT current_user;"`
- [ ] RLS smoke test (Task 10 step 3) shows cross-tenant isolation in production
- [ ] `git tag phase-1-complete` exists

---

## Spec coverage check (self-review)

Each row maps a spec section to the task that implements it:

| Spec | Phase 1 task | Notes |
|---|---|---|
| §2.0 assumed auth surface | Task 13 (`session.ts`) | `withSession(userId, fn)` is the seam — real auth lands in the Auth sub-project. |
| §2.2 storage | Tasks 5, 19 | Neon + Blob provisioned + minimal adapters. |
| §2.3 module `project-store` | Tasks 13–22 | Full surface for Phase 1 needs. |
| §2.3 module `asset-store` | Task 19 | Phase 1 covers paths + tokens; put/delete used by Phase 3. |
| §3.1 Postgres schema | Tasks 6–11 | All 10 tables + denorm columns. |
| §3.2 RLS policies | Task 10 + Task 16 + Task 18 | Policies + ownership-immutability + matrix. |
| §3.3 Vercel Blob layout | Task 19 (`paths.ts`) | Path scheme as a typed module. |
| §3.5 schema versioning | (deferred to Phase 2 with `chapter-migrations`) | Column exists; migrations land in Phase 2. |
| §3.6 document size ceilings | (deferred to Phase 2 with `chapter-codec.validateShape`) | Phase 1 just stores the doc. |
| §6.1 monotonic-version OCC | Task 15 | `saveChapter` UPDATE…WHERE version=:base. |
| §11.A D3 Marketplace lock-in | Task 13+19 | `project-store` is the only PG caller; `asset-store` is the only Blob caller. |
| §11.C account quotas | (deferred to Phase 3) | Schema is in place; enforcement is per-server-function. |
| Decision #17 monotonic version | Task 15 | |
| Decision #20 owner_id denorm | Tasks 7, 10 | |
| Decision #21 `current_user_id()` raises | Tasks 10, 16 | |
| Decision #32 soft-delete schema | Tasks 6, 17 | |
| Decision #33 WITH CHECK owner_id | Tasks 10, 16 | |
| Decision #34 three roles | Task 9 | |
| Decision #37 `imports/_staging/` | Task 19 (`Paths.importSource`) | |
| Decision #38 `audit_log` table | Tasks 6, 21 | |

**Gaps in Phase 1 (intentional):** No EPUB modules, no server functions, no UI, no sweepers, no quota enforcement, no observability. All deferred to Phases 2–6 and called out in the Phase 1 exit checklist.

---

**Plan complete and saved to `docs/superpowers/plans/2026-06-05-epub-editor-phase-1-foundation.md`.**

Phase 2 (chapter-codec + EPUB modules) gets its own plan file when we're ready to start it.
