# EPUB Editor Core — Design

**Status:** Draft for review
**Date:** 2026-06-05
**Scope:** EPUB Editor Core sub-project of a larger online EPUB editor platform. Sibling sub-projects (Publisher Collaboration, Distribution, Auth & User Management beyond the minimum needed here) are deliberately out of scope and will each get their own spec.

---

## 1. Goals & non-goals

### 1.1 Goals
- A web novel author can create a multi-chapter book from a blank project, save it, and export a valid EPUB 3 that opens cleanly in Apple Books, Calibre, and Google Play Books, and passes `epubcheck`.
- An author can upload an existing `.epub` (2 or 3), edit chapters and metadata, and re-export a valid EPUB 3.
- A live preview pane renders chapter content as it will appear in a reading app.
- Autosave with bounded version history; an author can recover from accidental deletes and browser crashes.

### 1.2 Non-goals (MVP)
- Real-time collaboration / co-authoring on the same chapter.
- DRM application or removal.
- Media overlays / SMIL / fixed-layout EPUBs / scripted EPUB content.
- Tables, code blocks, embedded video/audio inside chapters.
- Background/queued imports above 200 MB total uncompressed.
- Publisher review workflows, distribution pipelines, role-based access (separate sub-projects).

### 1.3 Primary user
Web novel authors, predominantly Korean. Non-technical. Never sees XHTML/CSS source. Writes in prose-first WYSIWYG.

---

## 2. Architecture overview

### 2.0 Assumed auth surface

This spec is for the Editor Core only, but it depends on a minimal auth surface that a separate Auth sub-project will own. What Editor Core assumes exists:

- An authenticated session that gives every server function a stable `current_user_id` (UUID) and exposes it as the Postgres `app.current_user_id` setting per request.
- A `users` row exists for every authenticated user before they hit any editor endpoint.
- Sign-in / sign-up / session lifetime is **not** in this spec.

Expected provider: a Vercel Marketplace auth integration (e.g. Clerk) chosen during Auth sub-project design. The Editor Core code only ever calls `current_user_id()` and `assertOwnership(user_id, project_id)`; it does not know which provider sits behind those.

### 2.1 Browser / server split

- **Browser (TanStack Start client)** owns the editor (TipTap / ProseMirror), the chapter sidebar, the metadata form, and a sandboxed iframe preview that renders via a JSON→XHTML serializer running locally. No server round-trip for typing latency.
- **Server (Vercel Fluid Compute via TanStack Start server functions)** owns EPUB parsing, EPUB building, `epubcheck` validation, persistence, and asset I/O.

### 2.2 Storage

- **Neon Postgres** (Vercel Marketplace) — text/structure: projects, chapters (as `jsonb`), metadata, autosave version log, exports queue, validation cache.
- **Vercel Blob** (private) — binary artifacts: cover images, embedded images, fonts, imported source `.epub` archives, exported `.epub` artifacts.

### 2.3 Server modules

Each module is plain TypeScript, framework-agnostic, and independently unit-testable. Server functions are thin orchestrators that call into these modules.

| Module | Responsibility |
|---|---|
| `epub-parse` | `Buffer → Project` (pure). Orchestrates the parse pipeline; delegates to `opf-reader`, `nav-reader`, and `chapter-codec`. |
| `opf-reader` | OPF XML → `{ metadata, spine, manifest }` (pure). Knows OPF2 ↔ OPF3 mapping. |
| `nav-reader` | NCX or `nav.xhtml` → ordered TOC. Synthesizes from spine + titles when absent. |
| `epub-build` | `Project → Buffer` (pure). Orchestrates the build pipeline; delegates to `opf-writer`, `nav-writer`, `epub-zip`. |
| `opf-writer` | `{ metadata, spine, manifest }` → OPF3 XML. |
| `nav-writer` | TOC → `nav.xhtml` (with landmarks). |
| `epub-zip` | Files dict → `.epub` Buffer with the EPUB-mandated layout (`mimetype` first, STORED, no extra fields; everything else DEFLATE). Owns the zip-layout invariant. |
| `epub-validate` | Runs `epubcheck` (pinned jar version) against a `.epub` buffer; returns structured issues. **Runs in an isolated Fluid Compute function** (see §7) with no DB credentials and no Blob write tokens. |
| `chapter-codec` | ProseMirror JSON ↔ EPUB XHTML. **Shared between browser preview and server export.** Pure; depends on an injected `{ parseXML, serializeXML }` adapter. Exposes `normalize(doc)` (the canonical-form normalizer used by the round-trip test) and `validateShape(doc)` (pure schema/attribute/bounds checks — node/mark allowlist, href scheme allowlist, document size/depth/length caps, prototype-pollution-safe parse). Cross-references to other tables (`image.src` UUIDs in `assets`) are validated by `chapter-ops.validateReferences(doc, project_id)` instead, which is impure by design. |
| `chapter-migrations` | Versioned forward-migration chain (`doc_schema_version` v1 → v2 → …). Separate from `chapter-codec` so codec stays single-purpose. |
| `xml-adapter` | Two implementations: `node-xml-adapter` (`fast-xml-parser` hardened with `ignoreDeclaration: true`, `processEntities: false`, no DTD) and `browser-xml-adapter` (`DOMParser`/`XMLSerializer`). Both expose the same `{ parseXML, serializeXML, canonicalizeXHTML }` interface. |
| `chapter-ops` | Domain layer between server functions and `project-store`. Owns reorder-with-gapped-positions, draft toggling, restore-as-current vs restore-as-new-chapter, footnote integrity at split time, and `validateReferences(doc, project_id)` — the impure half of doc validation that cross-checks `image.src` UUIDs against `assets` rows. |
| `project-store` | Postgres adapter for projects, chapters, autosaves, imports, exports, validation runs. Plain CRUD; no business logic. **Only Postgres caller** in the codebase (Marketplace lock-in escape hatch). |
| `asset-store` | Vercel Blob adapter for binaries. Owns the upload-token minting policy in §5.1, §5.7. |
| `epub-pending-sweeper` | Daily Vercel Cron. Deletes blobs under `imports/_staging/` matching the three-condition invariant in §3.3. Idempotent. |
| `validation-cache-sweeper` | Daily Vercel Cron. Evicts `validation_results` rows older than 30 days. |
| `autosave-retention-sweeper` | Daily Vercel Cron. Enforces tiered autosave retention (see §6.3). |

### 2.4 Why these boundaries
- The editor never knows about the `.epub` file format — only ProseMirror JSON. WYSIWYG layer stays simple; the EPUB toolchain evolves independently.
- Preview and export share one serializer, so what the author sees in preview is byte-equivalent to what ships in the exported `.epub`.
- Storage splits by shape: text-shaped data in Postgres, binary-shaped data in Blob. Each backend stays in its lane.

### 2.5 Stack summary
- **Frontend & server functions:** TanStack Start on Vercel
- **Compute:** Vercel Fluid Compute (Node.js 24 LTS)
- **Database:** Neon Postgres (Vercel Marketplace)
- **Blob storage:** Vercel Blob, private bucket
- **Background jobs:** Vercel Cron + (where applicable) Vercel Queues for async import/export
- **Editor:** TipTap (ProseMirror)

---

## 3. Data model

### 3.1 Postgres schema

```text
users
  id              uuid pk
  email           text unique
  created_at      timestamptz

projects                                       -- one book
  id              uuid pk
  owner_id        uuid → users
  title           text
  language        text                          -- e.g. 'ko'
  metadata        jsonb                         -- Dublin Core (not title/language, which are first-class columns):
                                                --   author, publisher, isbn (optional), description,
                                                --   subjects[], contributors[]
  cover_asset_id  uuid → assets nullable
  source_import_asset_id uuid → assets nullable -- original uploaded .epub, if any
  project_version bigint NOT NULL DEFAULT 0     -- bumped by trigger on any chapter/metadata save; used for export idempotency
  deleted_at      timestamptz nullable          -- soft-delete (§11.C). NULL = active; non-null = scheduled for hard-delete after 30d
  created_at      timestamptz
  updated_at      timestamptz

chapters                                       -- ordered list inside a project
  id                  uuid pk
  project_id          uuid → projects
  owner_id            uuid → users               -- denormalized from projects for RLS speed (kept in sync via trigger)
  deleted_at          timestamptz nullable       -- denormalized from projects.deleted_at by the same trigger family
  position            integer                   -- gapped (1024, 2048…) for cheap reorders
  title               text
  doc                 jsonb                     -- ProseMirror JSON
  doc_schema_version  integer NOT NULL DEFAULT 1
  version             bigint NOT NULL DEFAULT 0  -- monotonic OCC token; incremented in every UPDATE
  word_count          integer                   -- cached
  is_draft            boolean DEFAULT false
  updated_at          timestamptz                -- human-facing only; NEVER used for concurrency checks
  unique(project_id, position) WHERE deleted_at IS NULL

chapter_autosaves                              -- bounded version log
  id              uuid pk
  chapter_id      uuid → chapters
  owner_id        uuid → users                   -- denormalized (trigger-maintained) for RLS
  deleted_at      timestamptz nullable           -- denormalized; rows belonging to a soft-deleted project are hidden by RLS
  doc             jsonb
  doc_schema_version integer
  saved_at        timestamptz
  source          text                          -- 'autosave' | 'manual' | 'pre-import-overwrite'

assets                                         -- manifest of Blob objects
  id              uuid pk
  project_id      uuid → projects
  owner_id        uuid → users                   -- denormalized (trigger-maintained) for RLS
  deleted_at      timestamptz nullable           -- denormalized
  kind            text                          -- 'cover' | 'image' | 'font' | 'source-epub' | 'export-epub'
  blob_path       text unique                   -- path inside Vercel Blob (private)
  content_type    text
  byte_size       bigint
  sha256          text
  created_at      timestamptz

imports
  id                  uuid pk
  created_by          uuid → users               -- owner of the import attempt; used by RLS while project_id is null
  project_id          uuid → projects nullable   -- null until persist stage completes
  source_blob_path    text unique                -- staging path for the uploaded .epub
  client_sha256       text                       -- hash claimed by the client at upload-token mint time
  server_sha256       text nullable              -- hash recomputed by the server post-upload; null until import.begin
  byte_size           bigint                     -- byte size declared by the client (matched against upload-token cap)
  status              text                       -- 'awaiting-upload'|'pending'|'parsing'|'persisting'|'done'|'failed'
  warnings            jsonb                      -- collected during parse
  upload_token_revoked boolean DEFAULT false     -- set true after server_sha256 matches; further writes denied
  started_at          timestamptz
  finished_at         timestamptz nullable
  error               text nullable
  unique(created_by, server_sha256) WHERE server_sha256 IS NOT NULL  -- idempotency keyed on SERVER hash

exports
  id              uuid pk
  project_id      uuid → projects
  owner_id        uuid → users                   -- denormalized (trigger-maintained) for RLS
  deleted_at      timestamptz nullable           -- denormalized
  status          text                          -- 'pending'|'packaging'|'validating'|'done'|'failed'|'superseded'
  options         jsonb                         -- { include_drafts, validate, ... }
  base_project_version  bigint                  -- snapshot token; see §8.4
  asset_id        uuid → assets nullable        -- set when status='done' AND not superseded; superseded exports never gain an asset_id (see §8.4)
  validation      jsonb                         -- { errors[], warnings[], status: 'pass'|'fail'|'skipped-by-user'|'skipped-rate-limited' }
  supplanted_by   uuid → exports nullable        -- forward pointer when status='superseded'
  started_at      timestamptz
  finished_at     timestamptz nullable
  error           text nullable

validation_results                              -- global cache keyed on file hash
  sha256          text pk                       -- SERVER-INTERNAL ONLY: never queried by sha256 from a client surface
  issues          jsonb                         -- structured epubcheck output
  ran_at          timestamptz                   -- TTL: 30d via background job

validation_runs                                 -- per-project daily run counter
  project_id      uuid → projects
  run_date        date                          -- YYYY-MM-DD in project owner's timezone (default UTC)
  run_count       integer NOT NULL DEFAULT 0
  primary key (project_id, run_date)

audit_log                                       -- append-only operational audit log (§11.C manuscript-PII)
  id              uuid pk
  occurred_at     timestamptz NOT NULL DEFAULT now()
  actor_role      text NOT NULL                 -- 'service_admin' | 'user' | 'system'
  actor_id        uuid nullable                 -- the user_id when actor_role='user', else null
  target_user_id  uuid → users nullable         -- user whose data was touched (e.g. restore-from-backup affected user)
  target_resource text                          -- 'project' | 'export-epub' | 'source-epub' | ...
  target_id       uuid nullable
  action          text NOT NULL                 -- 'restore-from-backup' | 'soft-delete' | 'hard-delete' | 'transfer-ownership' | ...
  notes           jsonb                         -- structured context (does NOT include manuscript content)
  -- RLS: read-only to the affected user (`target_user_id = current_user_id()`) AND to service_admin role.
  -- INSERTs only allowed via privileged role; no UPDATE/DELETE policy (append-only).
```

### 3.2 Row-Level Security

RLS is enabled on `projects`, `chapters`, `assets`, `chapter_autosaves`, `imports`, `exports` as defense-in-depth on top of application-level ownership checks.

**Denormalized owner column.** Every table denormalizes `owner_id` (kept in sync by a `BEFORE INSERT/UPDATE` trigger sourced from `projects.owner_id`). This removes the `EXISTS (SELECT 1 FROM projects...)` join from every RLS check — every policy is the same constant-time predicate `owner_id = current_user_id()`. The trigger is the single source of truth; application code never sets `owner_id` directly on child tables.

**Per-table policy** (uniform shape; soft-delete filter applies on read paths):
- `projects`:
  - `USING (owner_id = current_user_id() AND (deleted_at IS NULL OR current_setting('app.include_deleted', true) = 'true'))`
  - `WITH CHECK (owner_id = current_user_id())` — users cannot transfer ownership; the OLD/NEW comparison is enforced by an additional `BEFORE UPDATE` trigger that rejects `OLD.owner_id IS DISTINCT FROM NEW.owner_id` unless the executing role is the privileged `service_admin` role (used by a future account-transfer feature; not exposed to MVP authors).
- `chapters`, `assets`, `chapter_autosaves`, `exports`: `USING (owner_id = current_user_id() AND deleted_at IS NULL)` plus `WITH CHECK (owner_id = current_user_id())`. The `deleted_at` column is denormalized from `projects.deleted_at` by the same trigger family that maintains `owner_id`.
- `imports`: `USING (created_by = current_user_id())` plus `WITH CHECK (created_by = current_user_id())`. `created_by` is set at upload-token mint time and is RLS-keyed instead of `owner_id` (since `project_id` is null during the awaiting-upload window).

**Trash / soft-delete escape hatch.** A "Trash" surface for the user requires reading soft-deleted projects. The session sets `SET LOCAL app.include_deleted = 'true'` for the duration of the trash-list / restore-from-trash transaction. The flag is `LOCAL`-scoped so it cannot leak across requests. Other RLS-protected operations (write paths, child-table reads) never see soft-deleted rows regardless of this flag.

**Ownership transfer.** Not in MVP (per §11.B). When it lands as part of the collab sub-project, an `AFTER UPDATE OF owner_id ON projects` cascade trigger must rewrite `owner_id` on every child row (chapters, assets, chapter_autosaves, exports) in the same transaction; otherwise RLS will momentarily hide the moved data from the new owner. The trigger pattern is recorded here so the MVP shape is future-compatible.

**Roles & RLS bypass.** Three Postgres roles in MVP:
- `editor_app` — used by Fluid Compute server functions. RLS is `FORCE`d for this role; every query must `SET LOCAL app.current_user_id`. This is the user-facing data plane.
- `service_admin` — used by the sweepers, the audit-log writer, the ownership-transfer trigger, and the restore-from-backup tooling. Has `BYPASSRLS`. Never holds outbound network credentials; only used inside dedicated sweeper / cron functions.
- Neon platform / system roles — used by autovacuum, health checks, the startup pool-config check. `BYPASSRLS` (platform default).

The MVP application connection pool uses `editor_app`; sweepers connect via a separate pool that uses `service_admin`. Mixing roles on the same pool is disallowed.

**`current_user_id()` semantics:**
- Resolves a session-scoped Postgres setting `app.current_user_id`.
- Defined as: `IF current_setting('app.current_user_id', true) IS NULL OR '' THEN RAISE EXCEPTION 'app.current_user_id is not set'; END IF`. Missing-setting is loud, not silent — bugs cannot fail open.
- Every request sets the setting at the start of its transaction with `SET LOCAL`, scoped to the transaction (cleared at COMMIT/ROLLBACK).
- Neon connection pooling **must be in session mode** for editor connections, not transaction mode, so connection-state leaks between requests are impossible. Documented as a deployment invariant; a startup check fails fast if pooler is mis-configured.

**Forward-compatibility note (publisher collaboration sub-project).** When project sharing lands, the `owner_id = current_user_id()` policies will be rewritten as `EXISTS (SELECT 1 FROM project_acl ...)`. The denormalization will then move from `owner_id` to a `project_acl_signature` column updated by the same trigger pattern. Recorded here so callers don't grow dependencies on the v1 single-owner shape.

### 3.3 Vercel Blob layout

All blobs private. The `project_id` segment is for operational clarity, **not** as a security boundary; authorization is enforced by the application + RLS (see §3.2, §7).

**Paths created by ongoing project edits** (assets uploaded via the editor, exports):

```text
projects/{project_id}/cover/{asset_id}.{ext}
projects/{project_id}/images/{asset_id}.{ext}
projects/{project_id}/fonts/{asset_id}.{ext}
projects/{project_id}/exports/{ts}-{asset_id}.epub
```

**Paths created by import.** Blobs are uploaded to a transient `_staging/` prefix and a Postgres `assets` row inserted in stage 5 records the same path as the permanent location. Naming convention:

```text
imports/_staging/{import_id}/source.epub          -- during upload + parse (sweeper-eligible if abandoned)
imports/_staging/{import_id}/images/{n}.{ext}
imports/_staging/{import_id}/fonts/{n}.{ext}
```

The `_staging/` prefix is **operationally meaningful**: any blob under `imports/_staging/` that no `assets` row references is a candidate for sweep. A blob remains under `imports/_staging/` even after stage 5 commits — Blob paths are immutable references, and rewriting the path would either require a copy (cost) or a delete-and-recreate (race). The `assets` row's path serves as the public reference; the directory name is internal-implementation detail. We document this so future maintainers don't read "_staging" and assume the blob is transient.

The `epub-pending-sweeper` cron only deletes an `imports/_staging/{import_id}/...` blob when **all three** of the following hold:

1. No `assets` row references it,
2. The associated `imports.status` is in a **terminal** state — `'failed'`, or `'done'` with `project_id IS NULL` (a no-op import), or no `imports` row exists at all,
3. `imports.started_at` (or the blob's `uploaded_at`, whichever is later) is older than 24 h.

This protects a long-running import (e.g. a 22h parse of a pathological file) from having its staging blobs swept underneath it. The sweeper additionally takes a Postgres advisory lock per `import_id` before deletion so it cannot race with a stage-5 transaction that's about to insert `assets` rows pointing at those blobs.

### 3.4 ProseMirror chapter schema (MVP)

**Nodes:** `doc`, `paragraph`, `heading` (levels 1–3), `hard_break`, `horizontal_rule` (scene break), `blockquote`, `ordered_list`, `bullet_list`, `list_item`, `image` (`src=asset_id`, `alt`, optional caption), `footnote` (inline mark with id → footnote_block at end-of-chapter).

**Marks:** `bold`, `italic`, `underline`, `strikethrough`, `ruby` (CJK phonetic annotation; used by Hanja/wuxia novels), `link` (href; sanitized at export).

**Excluded from MVP:** tables, code blocks, embedded video/audio, raw HTML, custom CSS classes.

### 3.5 Schema evolution

`chapters.doc_schema_version` records the version of the ProseMirror schema the doc was last written against. The `chapter-migrations` module owns the version chain (`v1 → v2 → ...`) and forward-migrates docs on read. A new node or removed mark bumps the version; existing docs continue to load. Versions are **monotonic-forward-only** — a chapter written by `doc_schema_version = 5` is **not** readable by a server that only knows v1–v4 (the load path rejects with a clear "your client is out of date; reload" error rather than silently corrupting). This means rollbacks that cross a schema bump are not safe and must be planned with the deployment pipeline.

### 3.6 Document size ceilings & future split

- Every chapter doc is capped at **2 MB serialized JSON / 250 000 characters of text** (~50 k words) by `chapter-codec.validate()` (§6.2.1). A chapter exceeding the cap is rejected at save; the UI prompts the author to split it.
- A typical web novel chapter is 3–10 k words / 15–50 KB JSON, so this cap is many multiples above realistic content. The cap exists to bound `jsonb` UPDATE latency and `chapter.save` TOAST behavior.
- A 1 000-chapter project with average 50 KB docs sits at ~50 MB total in `chapters.doc`. Postgres handles this comfortably; the spine OPF synthesis at export time is the next bottleneck (loads all chapter IDs, not docs).
- **Future split (post-MVP, not in scope):** if a need to exceed the 2 MB cap emerges, the path is a `chapter_blocks` child table keyed on `(chapter_id, position)`, each holding a block-level ProseMirror doc. `chapter-codec` already operates on a tree, so the split is a storage refactor only. This is recorded as a known migration path, not a current plan.

---

## 4. Editor UI

### 4.1 Layout (hybrid)

Default: a single-canvas writing surface (wide column, focused writing). A toolbar toggle switches to a split view with a live preview pane on the right. The author picks per moment — focus mode while drafting, split while polishing.

### 4.2 Persistent UI elements
- **Left rail (56 px):** Library, Search, Assets, Stats
- **Chapter sidebar (~220 px):** ordered list with drag-reorder, "+ new chapter", right-click rename/delete
- **Top bar:** book title · autosave indicator · Edit/Preview toggle · Metadata · Export
- **Bottom status:** save state · word count · language · target format
- **Metadata + Export** open as modals/drawers — never their own routes — so chapter context is never lost
- **TipTap bubble menu** appears on selection for inline marks (bold / italic / ruby / link)

### 4.3 Preview pane

Renders the current chapter via `chapter-codec` (with the injected `browser-xml-adapter`) into a sandboxed iframe. The iframe is served from a **dedicated origin** (e.g. `preview.<host>`) and uses `sandbox` without `allow-scripts`. CSP on the preview origin blocks all script. See §7.

---

## 5. Import flow

### 5.1 Async pipeline

Authors drop an `.epub` into the library. The pipeline is always async — no synchronous mode — so timing and UX are predictable regardless of file size. The compressed upload is capped at **80 MB**; the uncompressed cap (200 MB / 100× ratio / 10 000 entries) applies during parse.

```text
Browser                                      Server
─────────                                    ──────
0. POST import.create_upload({ client_sha256, byte_size })
                                             ┌──────────────────────────────────────┐
                                             │ Mints a @vercel/blob client token    │
                                             │ scoped to:                            │
                                             │   pathname = imports/_staging/        │
                                             │              {import_id}/source.epub  │
                                             │   allowOverwrite = false              │
                                             │   addRandomSuffix = false             │
                                             │   maximumSizeInBytes = 80MB           │
                                             │   validUntil = now + 10 min           │
                                             │ INSERT imports (created_by, status=    │
                                             │   'awaiting-upload', client_sha256)    │
                                             │ Returns { import_id, upload_token }   │
                                             └──────────────────────────────────────┘
1. PUT .epub bytes to Blob using upload_token (path/size/expiry enforced by Blob)
2. POST import.begin({ import_id })
                                             ┌──────────────────────────────────────┐
                                             │ Re-stream the uploaded blob, recompute│
                                             │ server_sha256. On mismatch:           │
                                             │   UPDATE imports SET status='failed', │
                                             │     upload_token_revoked=true,        │
                                             │     error='sha256 mismatch'           │
                                             │   (no parse, no async worker)         │
                                             │   The blob is now eligible for sweep  │
                                             │   per §3.3 condition 2 (terminal      │
                                             │   status). Client gets 409 with the   │
                                             │   structured reason.                  │
                                             │ On match, revoke further write tokens │
                                             │ to the path (effectively immutable). │
                                             │ Idempotency: if (created_by,          │
                                             │   server_sha256) maps to an existing  │
                                             │   'done' import on this user, return  │
                                             │   that import_id; else continue.      │
                                             │ Kick off async worker.                │
                                             └──────────────────────────────────────┘
3. poll/SSE import.status(import_id)
4. on done → render import report (chapters, warnings with deep links)
```

**Why the two-step upload pattern:**
- Client uploads directly to Blob (no proxy through Fluid Compute → no 80 MB streaming cost on the server) but only with a token that pins path, size, and expiry. A malicious client cannot overwrite another user's `imports/_staging/` blob or write to arbitrary paths.
- The server **re-hashes** the bytes after upload and compares to the client-asserted hash. A racing-replace attack (modify bytes between upload and parse) fails the check. After re-hashing, the path's write tokens are revoked so the bytes are effectively immutable.
- The `imports` row's idempotency key uses the **server-computed** `server_sha256`, never the client's claim.

**Double-click / retry semantics.** The user double-clicks "Upload" → two `import.create_upload` calls succeed in parallel, each returns a distinct `import_id` and a distinct upload path. Both client uploads complete, both `import.begin` calls fire, both rehash to the same `server_sha256`. Inside `import.begin`:
- The first to UPDATE `imports SET server_sha256 = ...` wins.
- The second hits the partial unique constraint `unique(created_by, server_sha256) WHERE server_sha256 IS NOT NULL`. The constraint violation is caught and reconciled: the second row is marked `status='failed'`, `error='duplicate of <first_import_id>'`, its blob becomes sweep-eligible, and the server returns the first row's `import_id` to the client (idempotent retry behavior — the user sees one import, not two).
- If the first import is still in a non-terminal state when the second fires, the second just polls the first's status via the returned `import_id`.

### 5.2 Server stages

Each stage updates `imports.status` so the client can render progress.

| # | Stage | Behavior | Failure mode |
|---|---|---|---|
| 1 | **Stream-open archive** | Stream-unzip into memory enforcing three caps: total uncompressed ≤ 200 MB, per-entry compression ratio ≤ 100×, entry count ≤ 10 000. Reject any entry whose normalized path escapes the archive root. Validate `mimetype` entry, container.xml. | Hard fail (zip bomb, path traversal, bad container). |
| 2 | **Read package** | OPF parsed with `fast-xml-parser` (`ignoreDeclaration: true`, `processEntities: false`, no DTD). Detect DRM via `META-INF/encryption.xml`: any non-obfuscation algorithm → hard-fail "DRM-protected, cannot import". Reject manifest items with the `remote-resources` property. | Hard fail. |
| 3 | **Convert chapters** | Each spine XHTML → ProseMirror JSON via `chapter-codec` (with `node-xml-adapter`). Lossy nodes are downgraded to `paragraph` and recorded as warnings. Strip MediaOverlays / fixed-layout metadata / scripted content with warnings. After conversion, run `chapter-codec.validateShape(doc)` on each chapter; phase-B `validateReferences` runs in stage 5 instead. | Soft fail per chapter. |
| 4 | **Extract assets, de-obfuscate fonts** | Upload manifest entries to staging prefix `imports/_staging/{import_id}/...`. Apply IDPF + Adobe font de-obfuscation when `encryption.xml` declares it. SVG sanitized via DOMPurify with `USE_PROFILES: { svg: true, svgFilters: true }`. Unsupported MIME → skip + warn. | Soft fail per asset. |
| 5 | **Persist** | One Postgres transaction: insert `projects` (with `source_import_asset_id` pointing at the staging source.epub), `chapters` (with `doc_schema_version`), and `assets` rows recording the final blob paths (which remain at the `_pending` paths — paths are immutable refs, the sweeper only deletes paths *not* referenced by any `assets` row). Update `imports.status='done'`. | Hard fail: TX rollback. Orphaned blobs in `imports/_staging/` are cleaned up by the daily sweeper. |

### 5.3 EPUB 2 → 3 internal upgrade

During stage 2: NCX (`toc.ncx`) is converted to an EPUB 3 `nav.xhtml` (synthesized from spine + chapter titles if NCX is absent). OPF2 metadata fields are mapped to OPF3 (`<dc:creator opf:role>` → `<meta property="role">`). After conversion the project is indistinguishable from one born as EPUB 3. There is no legacy mode.

### 5.4 Edge content decisions (explicit)

| Edge case | Behavior |
|---|---|
| DRM (non-obfuscation `encryption.xml`) | Hard-fail at stage 2 with "DRM-protected, cannot import". |
| Font obfuscation (IDPF or Adobe) | De-obfuscated at stage 4. Lossless. |
| MediaOverlays / SMIL | Stripped with per-chapter warning. |
| Fixed-layout metadata | Stripped; reflowable replacement. Warning surfaced. |
| Scripted content (`<script>`, `properties="scripted"`) | Stripped at stage 3. |
| Remote resources (`remote-resources` property, external URLs in `src`) | Rejected at stage 2. Server never fetches external URLs. |

### 5.5 Import report

When `imports.status` reaches `done`, the UI shows:
- Project title and chapter count
- A list of warnings — each is a deep link to a chapter (+ optional in-chapter position) so the author can decide what to do
- "Open in editor" button

### 5.6 Source archive retention

The original imported `.epub` stays in Blob at the staging path `imports/_staging/{import_id}/source.epub` (referenced from an `assets` row of `kind='source-epub'`, so the sweeper leaves it alone) while the project is active. It is deleted only when the project itself is deleted. This enables a future "compare to original" feature and lets us re-import on a future serializer bugfix.

### 5.7 In-editor asset upload (images, fonts, cover)

Distinct from `.epub` import: when an author inserts an image mid-chapter or uploads a cover, the flow is:

```text
1. POST asset.create_upload({ project_id, kind, content_type, byte_size, client_sha256 })
                                            ┌──────────────────────────────────────┐
                                            │ assertOwnership(user, project_id)    │
                                            │ Validate kind in {cover, image, font}│
                                            │ Validate content_type in allowlist:  │
                                            │   image/png|jpeg|webp|gif|svg+xml    │
                                            │   font/woff2 (only; no eot/ttf/otf)  │
                                            │ Validate byte_size cap per kind:     │
                                            │   image ≤ 10 MB, cover ≤ 10 MB,      │
                                            │   font ≤ 2 MB                        │
                                            │ Mint client token scoped to:         │
                                            │   projects/{project_id}/{kind}/{id}  │
                                            │   allowOverwrite=false, expiry=10min │
                                            └──────────────────────────────────────┘
2. PUT bytes to Blob with the token
3. POST asset.finalize({ asset_id })
                                            ┌──────────────────────────────────────┐
                                            │ Re-hash bytes → verify sha256        │
                                            │ Magic-byte sniff (NOT Content-Type): │
                                            │   PNG: 89 50 4E 47, JPEG: FF D8 FF, │
                                            │   WebP: RIFF…WEBP, GIF: GIF87/89a    │
                                            │   WOFF2: 77 4F 46 32                 │
                                            │   SVG: must parse as XML; further    │
                                            │   sanitize with DOMPurify            │
                                            │ For raster images, decode header     │
                                            │   only: reject if width*height>50MP  │
                                            │   (decompression-bomb defense)       │
                                            │ For SVG: DOMPurify with              │
                                            │   USE_PROFILES:{svg:true,svgFilters: │
                                            │   true}, re-serialize, then write    │
                                            │   the CLEAN bytes to a FRESH path    │
                                            │   (projects/{project_id}/images/     │
                                            │   {asset_id}-sanitized.svg) using    │
                                            │   the server's service credential.   │
                                            │   The original upload path is        │
                                            │   deleted in the same TX. Avoids the │
                                            │   overwrite-after-revoke contradict- │
                                            │   tion entirely.                     │
                                            │ Revoke upload token; INSERT assets   │
                                            │ row pointing at the SANITIZED path,  │
                                            │ only after all checks pass           │
                                            └──────────────────────────────────────┘
```

**Asset serving:**
- Editor reads assets via signed Blob URLs (15-min TTL, same as exports).
- Assets are **never** served from the editor origin — they go through `assets.<eTLD+1>` (separate eTLD+1) with `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: cross-origin` on every response. Polyglot files cannot be reinterpreted as scripts under the editor origin.
- **Fonts** are served WITHOUT `Content-Disposition: attachment` (which would defeat `@font-face`). Instead, `Cross-Origin-Resource-Policy: cross-origin` + explicit `Access-Control-Allow-Origin: https://preview.<eTLD+1>` (with `Vary: Origin`) lets the preview iframe load fonts via `@font-face`. Non-font kinds (images) use the same CORP header; `<img>` no-CORS loads work without explicit ACAO.
- **Cross-origin policy file** at `assets.<eTLD+1>/.well-known/...` defines the ACAO allowlist so the policy is auditable.

---

## 6. Persistence: autosave & version history

### 6.1 Save lifecycle

```text
ProseMirror change → local pending doc → debounce 800 ms OR
                                          deadline 8 s since last save
                                                  ↓
                                  chapter.save({ chapter_id, doc, base_version })
                                                  ↓
                                                server
                       BEGIN TX
                       UPDATE chapters
                          SET doc=?, version=version+1, updated_at=now(), word_count=?
                        WHERE id=? AND version=:base_version
                       RETURNING version
                       -- 0 rows affected → 409 stale; client pulls fresh
                       INSERT chapter_autosaves (chapter_id, doc, doc_schema_version, source='autosave')
                       COMMIT
                                                  ↓
                                  toolbar indicator "Saved · 2 s ago"
```

### 6.2 Concurrency & crash recovery
- **Optimistic concurrency** via the monotonic `chapters.version` column. Client sends the value it loaded; server's UPDATE is conditional on `version=:base_version` and increments it atomically. 0 rows affected → 409 stale. UI surfaces a non-destructive banner: "This chapter changed in another tab. Reload to continue or keep editing locally and merge." (`updated_at` is human-facing only and is never used as a concurrency token — same-millisecond saves are not a race because `version` advances per UPDATE.)
- **IndexedDB crash buffer.** The pending doc is mirrored to IndexedDB on every transaction, along with the `version` it was based on. On reopen, the client compares local `version` against the server's current `version` and, when different, asks: "Restore unsaved changes from 14:32?" The decision is made by a pure function `shouldOfferRestore({ localDoc, localVersion, localTs, serverDoc, serverVersion }) → boolean` that is unit-tested directly (see §9.1). **Pinned decision matrix** (test cases are derived directly from this table):

  | localDoc | localVersion | serverDoc | serverVersion | Decision |
  |---|---|---|---|---|
  | null | — | — | — | `false` (nothing to restore) |
  | present | null | present | any | `true` (local edits never saved — strongest case) |
  | present | V | present | V | `false` (in sync; local has no unsaved edits) |
  | present | V | present | V (same value, but local doc differs from server doc) | `true` (unsaved edits since the last successful save) |
  | present | V | present | V+k (server ahead) | `true` AND show a "another tab/device saved newer changes" notice; restoring writes a new autosave under `source='manual'` so the user's local work isn't lost |
  | present | V | present | V−k (impossible under monotonic version) | `true` AND log a structured anomaly; treat as the V+k case for UX |
  | present | V | null (server row missing) | — | `true` AND show "your project was deleted on another device — restore as a new project?" |
- **Per-chapter saves** — a failure in one chapter does not block another. Metadata + cover changes use a separate `project.save` with the same pattern.

### 6.2.1 Server-side document validation

Validation is split into two phases — **pure shape** and **impure references** — so that `chapter-codec` stays a pure module.

**Phase A — `chapter-codec.validateShape(doc)` (pure):** runs on every `chapter.save`, `project.save`, and at the import path's stage 3 output (since stage 3 happens before `assets` rows exist).

- **Schema enforcement** — rejects any node or mark type outside the MVP schema (§3.4). Unknown types do not silently round-trip.
- **Attribute allowlist (shape only)** — `link.href` must match `^(https?:|mailto:)` (case-insensitive). `javascript:`, `data:`, and other schemes are rejected. `image.src` must be a syntactically-valid UUID (cross-table membership is checked in phase B).
- **Bounds** — total serialized JSON size ≤ 2 MB; nesting depth ≤ 32; total text content ≤ 250 000 characters (~50 k words). A chapter exceeding these is rejected and the UI prompts the author to split it.
- **Prototype pollution defense (concrete contract):** the parser unconditionally strips keys whose name (string-compared) equals `__proto__`, `constructor`, or `prototype` — regardless of the value type at that key, regardless of whether the container is an array or object, recursively across every level. Output objects are `Object.create(null)`-rooted so they cannot inherit a polluted `Object.prototype` even by accident. **Required failing tests** (both in §9.1):
  - `{"attrs": {"__proto__": {"polluted": true}}}`
  - `{"content": [{"attrs": {"constructor": {"prototype": {"x": 1}}}}]}`
  - `[{"__proto__": [{"foo": 1}]}]` (array containers)
  - `{"attrs": {"prototype": {"y": 2}}}` (string-keyed prototype, plain object)
- **Ruby + footnote integrity** — `footnote` mark IDs must reference a `footnote_block` in the same doc; orphan refs are rejected.

**Phase B — `chapter-ops.validateReferences(doc, project_id)` (impure):** runs **after** `validateShape` and **after** the import transaction's stage 5 (or before each `chapter.save` commits, inside the same TX). It:

- Cross-checks every `image.src` UUID against `assets` rows where `assets.project_id = project_id AND assets.kind IN ('image','cover')`. Orphan refs are rejected.
- On import, runs inside the stage-5 transaction *after* the `assets` rows are inserted but *before* the `chapters` rows are inserted, so the references-check sees the newly-inserted manifest. Failure → TX rollback.
- On `chapter.save`, runs inside the save TX after the UPDATE's `RETURNING`; on failure the TX is rolled back and the client gets a structured error listing the orphan refs.

Both phases run on the import path: phase A on stage-3 output, phase B inside stage 5. Any doc that reaches Postgres in a committed state has passed both.

### 6.3 Tiered retention

Enforced by the `autosave-retention-sweeper` daily cron:
- Keep **all** autosaves from the last 1 hour
- Keep **one per hour** for the last 24 hours
- Keep **one per day** for the last 7 days
- **Never evict** rows with `source='manual'` or `source='pre-import-overwrite'`

### 6.4 Version history UI

Per-chapter History modal lists timestamped autosaves with source labels (`autosave` / `📍 manual save "<note>"` / `pre-import-overwrite`). Three actions per entry:
- **Preview** — read-only render in a modal
- **Restore as current** — writes a new autosave first, then overwrites the chapter doc
- **Restore as new chapter** — inserts a new chapter at the bottom of the spine, for the "I want both versions" case

---

## 7. Security boundaries

| Concern | Mitigation |
|---|---|
| Zip bombs / decompression amplification | Stream-unzip; reject if total uncompressed > 200 MB, OR any entry compression ratio > 100×, OR entry count > 10 000. Tested against the `42.zip` fixture. |
| Path traversal in zip entries | Reject any entry whose normalized path contains `..` or escapes the archive root. |
| XXE / billion laughs / external entities | All XML parsed with `fast-xml-parser` configured `ignoreDeclaration: true`, `processEntities: false`. No DTD support. Unit test: malicious `<!DOCTYPE>` payload must throw. |
| SVG-as-XSS | All SVG sanitized via DOMPurify with `USE_PROFILES: { svg: true, svgFilters: true }` before storage. Rasterization is an option for paranoid mode. |
| Preview iframe XSS | Preview served from a **dedicated origin** (`preview.<host>`), iframe `sandbox` without `allow-scripts`. CSP on the preview origin blocks all script. Editor session cookies are scoped to the editor origin, so a successful XSS in preview cannot read them. |
| Manifest remote URLs (SSRF) | Hard-reject at import stage 2. Server never fetches external URLs. |
| DRM bypass attempts | `encryption.xml` with non-obfuscation algorithms is hard-rejected; we do not probe or strip DRM. |
| Multi-tenant isolation | Application-level `assertOwnership(user, project_id)` on every server function. Defense-in-depth via Postgres RLS on `projects`, `chapters`, `assets`, `chapter_autosaves`, `imports`, `exports`. |
| Blob authorization | All blobs private; server functions return short-lived (15 min) signed URLs via `@vercel/blob`, keyed to authenticated session. Path is not a security boundary on its own. |
| Direct-to-Blob upload tokens (§5.1, §5.7) | Client tokens are scoped to a specific pathname, max byte size, no-overwrite, no-random-suffix, and 10-minute expiry. Server re-hashes the bytes after upload and revokes further write tokens before parsing — TOCTOU defense. Idempotency keys use the **server-computed** hash, never the client's claim. |
| Server-side ProseMirror schema validation (§6.2.1) | `chapter-codec.validate(doc)` runs on every `chapter.save` and on stage-3 import output. Enforces node/mark allowlist, `link.href` scheme allowlist (`http`/`https`/`mailto:` only), `image.src` must be a UUID of a same-project asset, 2 MB / 32-deep / 250 k-char bounds, and prototype-pollution-safe parse. |
| In-editor asset upload validation (§5.7) | Magic-byte sniff (not Content-Type), MIME allowlist, per-kind size caps, 50 MP pixel-dimension cap for rasters (image-bomb defense), DOMPurify on SVG before storage. Assets served from a separate `assets.<host>` origin with `nosniff` + `Content-Disposition: attachment` for fonts; polyglot files cannot be reinterpreted under the editor origin. |
| Preview iframe origin deployment | `preview.<eTLD+1>` is a **genuinely separate Vercel project** (distinct deployment, distinct domain — not just a rewrite/path), so it lives at a different eTLD+1 from the editor. Editor session cookies are scoped to the editor origin's eTLD+1 and cannot be read from preview. CSP on the preview origin: `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://assets.<eTLD+1> data: blob:; font-src 'self' https://assets.<eTLD+1> data: blob:; frame-ancestors https://editor.<eTLD+1>; connect-src 'none'; base-uri 'none'; form-action 'none'`. The narrow `img-src`/`font-src` allowlist eliminates the tracking-pixel beacon vector even if a malicious doc bypasses `validateShape`. |
| `epubcheck` JVM sandboxing | `epub-validate` runs in a **separate Fluid Compute function** ("epubcheck-runner") with no DB credentials, no Blob write tokens, and `NODE_OPTIONS` / function env that disables outbound network. It receives a buffer over RPC, returns issues. A worst-case JVM exploit in epubcheck cannot reach Postgres or Blob. |
| Account-level abuse quotas | Per-user caps enforced at the application layer: max active projects, max concurrent imports, max daily exports, max total Blob bytes. Specific numbers in §11.A. epubcheck has both per-project AND per-user daily caps so an attacker creating many projects cannot bypass the limit. |
| ProseMirror JSON DoS | 2 MB / 32-deep / 250 k-char caps in `chapter-codec.validate()` (§6.2.1). `__proto__` / `constructor` / `prototype` keys stripped during parse. |
| Log injection & manuscript-as-PII | `title`, chapter `title`, `metadata.author`, and original filenames have CR/LF stripped before structured logging. Chapter `doc` content is classified as sensitive PII: never logged, never appears in Sentry breadcrumbs, never serialized into error-tracking payloads. |
| Supply chain | `epubcheck.jar`, `fast-xml-parser`, `DOMPurify`, `@vercel/blob`, ProseMirror packages pinned via lockfile. Renovate enabled with security-only auto-merge; major upgrades require PR review. `epubcheck` jar's sha256 committed to the repo and verified at build. |

---

## 8. Export flow

### 8.1 Async pipeline (same shape as import)

```text
Browser                                      Server
─────────                                    ──────
1. Open Export dialog → choose options (include_drafts, validate)
2. POST export.begin(project_id, options)
                                             ┌──────────────────────────────────────┐
                                             │ Read projects.project_version, set as │
                                             │   base_project_version on the new row │
                                             │ Idempotency key =                     │
                                             │   sha256(project_id,                  │
                                             │          base_project_version,        │
                                             │          options)                     │
                                             │ Same key → existing export_id; new    │
                                             │ key → supersede rule in §8.4          │
                                             └──────────────────────────────────────┘
3. poll/SSE export.status(export_id)
4. on done → show signed download URL + validation summary
```

### 8.2 Server stages

| # | Stage | Module | Notes |
|---|---|---|---|
| 1 | **Read** | `project-store` | Read-only PG TX snapshots project + chapters + assets. RLS enforces ownership. |
| 2 | **Serialize chapters** | `chapter-codec` (with `node-xml-adapter`); `chapter-migrations` forward-migrates docs older than current `doc_schema_version` first | Same code path as live preview. |
| 3 | **Package** | `epub-build` | Synthesizes `container.xml`, OPF3 (manifest + spine + Dublin Core), `nav.xhtml` (TOC + landmarks), pulls images/fonts from Blob. |
| 4 | **Zip** | `epub-build` | `mimetype` first, STORED (uncompressed, no extra fields); everything else DEFLATE. EPUB-spec-mandated layout. |
| 5 | **Validate** | `epub-validate` | sha256(buffer) keys `validation_results` cache (server-internal; never exposed by hash to clients — clients only see validation via `exports.export_id` they already own). Miss → run `epubcheck` subject to per-project daily cap (default 50). Cap-hit → status `done`, validation `'skipped-rate-limited'`. |
| 6 | **Persist + return** | `asset-store`, `project-store` | Upload buffer to `projects/{id}/exports/{ts}-{asset_id}.epub`. Insert `assets` row. Update `exports.status='done'`. Return signed download URL (15-min TTL). |

### 8.3 Export options dialog
- **Include drafts** — chapters with `is_draft=true` are normally excluded from spine/nav. Off by default.
- **Validate with epubcheck** — on by default. Off → stage 5 skipped; download arrives faster.
- **Cover image** — auto-picked from the project's cover asset. No upload at export time.
- **Compression** — DEFLATE only in MVP.

### 8.4 Concurrency & idempotency resolution

- **Idempotency key** = `sha256(project_id, base_project_version, options)` where `base_project_version` is a project-level monotonic counter bumped on every chapter/metadata save (separate from `chapters.version`; lives on `projects.project_version`).
- **Snapshot reads.** An export started at `base_project_version = V` always reads from that snapshot. Edits during the run do not affect the artifact.
- **One in-flight per project.** A second `export.begin` while one is running:
  - Same `base_project_version` AND same `options` → returns the existing `export_id` (idempotent retry, no new work).
  - Different `base_project_version` OR different `options` → the in-flight export's `status` is moved to `'superseded'` and a new export begins. Implementable as a single `INSERT … ON CONFLICT (project_id) WHERE status IN ('pending','packaging','validating') DO UPDATE SET status='superseded', supplanted_by=:new_id RETURNING ...` followed by the new `INSERT`.
- **Worker behavior on supersession.** The export worker checks `exports.status` at the start of each stage. On observing `'superseded'`, it **aborts before stage 6** — no Blob upload, no `assets` row, no orphan artifact. (If it has already committed stage 6 in a race, the immediately-following check inside the same TX rolls back the upload + `assets` row.) This means a superseded export's `asset_id` is always `NULL` by construction.
- **Status fetch.** Calling `export.status` on a completed export mints a fresh signed download URL (15-min TTL). On a superseded export, it returns `{ status: 'superseded', supplanted_by: <new_export_id> }`.
- **Client UX contract.** A client polling a superseded export **must auto-redirect** its progress UI to `supplanted_by` and continue polling from there. From the author's point of view, the second "Export" click subsumes the first — they see one continuous progress sequence, not two competing ones. (This is a single-sentence client contract; the spec records it here so it cannot drift.)
- **Double-click race.** Two rapid `export.begin` calls with the same `base_project_version` and `options` produce the same idempotency key → second call returns the first's `export_id`. No supersession occurs.

### 8.5 Exports list

Project view shows the last N exports with timestamp + validation summary; the author can re-download any of them while the underlying asset still exists.

---

## 9. Testing strategy

### 9.1 Layers

| Layer | Tool | What it proves |
|---|---|---|
| Pure modules (`epub-parse`, `epub-build`, `chapter-codec`, `chapter-migrations`) | Vitest + `fast-check` (property) | Round-trip: `normalize(parse(build(parse(buf)))) === normalize(parse(buf))`. The `normalize()` function itself is tested against **three laws**: (1) idempotence `normalize(normalize(x)) === normalize(x)`, (2) congruence with the semantic equivalence relation `eq(a,b) ⇒ normalize(a) === normalize(b)`, (3) preservation `eq(x, normalize(x))`. Properties exercised via fast-check generators over the §3.4 schema. |
| Serializer cross-platform parity | Vitest + jsdom + node | Same fixture run through both XML adapters + `canonicalizeXHTML()` is byte-equal. `canonicalizeXHTML()` itself is golden-tested against `(input XHTML, expected canonical XHTML)` pairs covering attribute reordering, NFC normalization, self-closing form, and entity escaping; plus a roundtrip law `parse(canon(serialize(parse(x)))) ≡ parse(x)` under DOM equivalence. |
| Security regressions | Vitest | Zip bomb, path traversal, XXE OPF, billion laughs OPF, malicious SVG, DRM EPUB — each produces expected hard-fail or sanitized output. |
| Storage adapters (`project-store`, `asset-store`) | Vitest + ephemeral Neon branch + local Blob emulator | RLS verified as a parametrized matrix: every RLS-protected table × `{SELECT, INSERT, UPDATE, DELETE}` × actor `{owner, stranger, unset-current-user-id}`. The `unset` case must `RAISE EXCEPTION` (per §3.2), not silently return zero rows. Includes a regression test that a reused pgbouncer connection cannot inherit a prior request's `app.current_user_id`. |
| Server functions (`import.*`, `export.*`, `chapter.save`) | Vitest + supertest-style invocation | Full pipelines including partial-failure recovery (PG rollback + sweeper leaves no orphans). **Test seam:** every stage transition is an atomic `UPDATE imports/exports SET status=...` AND emits a NOTIFY event. Tests `await` the NOTIFY (no `waitFor` retry loops). A test-only `import._advanceToStage(id, target)` runs in-process for stage-isolation tests; it is guarded by `if (process.env.NODE_ENV !== 'test') throw`. A CI step greps the production bundle and fails if the `_advanceToStage` symbol appears. Also covers: two-tab race (concurrent saves → 409 on the second), export supersede race (asserts `supplanted_by` chain + no orphan `assets` row on the superseded export), quota just-under/just-over for each of 5 quotas, audit-log row + email dispatch on restore-from-backup. |
| End-to-end | Playwright (chromium + webkit channels) | (1) blank → type → export opens in Calibre; (2) import → edit → re-export round-trips; (3) tab-close mid-edit (Playwright `context.close({force:true})`) → reopen → recover prompt fires (Playwright tests only the prompt wiring; the *decision logic* is covered by a Vitest unit test of the pure `shouldOfferRestore({ localDoc, localVersion, localTs, serverDoc, serverVersion })` function described in §6.2). |
| Visual regression (preview iframe) | Playwright + Chromatic/Percy | Snapshot the preview iframe rendering each fixture chapter. Catches serializer or stylesheet drift undetectable by HTML diff. |
| Accessibility | axe-core inside the editor + preview iframe | **Editor surface:** WCAG 2.1 AA gate in CI (build fails on AA violations); allowlist entries in `axe-allowlist.json` require PR justification. **Preview iframe:** axe-core configured at **AA-document-only** (heading order, image-alt presence, ruby `<rt>`/`<rb>` semantics, language attributes) — chrome controls (toolbar, sidebar) are out of scope inside the preview since the preview is rendering author content, not editor chrome. |
| Validity (external) | `epubcheck` CLI (pinned version) | `epubcheck.jar` is committed to the repo at a pinned major.minor (current target: 5.x; revisit per §11.policy). Every export-flow test asserts zero errors. Expected warnings live in `KNOWN_WARNINGS.md` as structured `{rule_id, fixture, reason}` entries. Adding to the snapshot requires PR justification; an `epubcheck` upgrade is a deliberate change recorded in the decision log. Per-test timeout: 60 s per `epubcheck` invocation. |
| Performance budgets | Vitest perf-harness + dedicated self-hosted runner | Three p95 targets from §11.C (typing < 50 ms, export < 30 s/1000-ch, preview re-render < 200 ms) enforced as: N ≥ 30 trials, **trimmed mean** of the middle 80% reported, baseline = rolling 7-day median on `main`. The gate is **two-condition**: `p95 > absolute budget` **AND** `median > 1.2× rolling baseline`. Single-condition trips do not fail CI (avoids noise-flap). On trip, CI labels the PR `perf-regression` and blocks merge until an owner ack is appended. |
| Soft-delete lifecycle | Vitest + ephemeral Neon branch | (a) soft-deleted project hidden from default library list; (b) reachable via the trash flow with `SET LOCAL app.include_deleted = 'true'`; (c) restore returns the project to active and clears `deleted_at` cascade through child tables; (d) hard-delete sweeper fires at `deleted_at + 30d` and removes all associated rows + blobs (verified against an inventory check); (e) PITR retention configured to 5 days so 35-day worst-case is enforced at the platform layer. |
| Reader-app smoke | Manual on release | Sample export opens cleanly in Apple Books, Calibre, Google Play Books. Tracked in release checklist. |

### 9.2 Fixture EPUBs in the repository

Two directories: `fixtures/synthetic/` (generated by the build pipeline — fast, deterministic, drives the round-trip and security tests) and `fixtures/real/` (curated public-domain EPUBs from Project Gutenberg, Wikisource KR, etc. — drives "real-world quirks" tests). Tests assert against both sets.

**Synthetic — happy path:**
- `minimal-3.epub` — smallest valid EPUB 3
- `multi-chapter-korean.epub` — 20+ chapters, Korean prose
- `long-series.epub` — **1 000+ chapters**, plain text, tests OPF spine size, nav.xhtml render time, position-integer math
- `with-images.epub` — embedded images and cover
- `with-ruby.epub` — Hanja + Hangul ruby annotations
- `heavy-footnotes.epub` — chapter with 100+ footnotes (footnote mark + footnote_block stress)
- `legacy-2.epub` — EPUB 2 with NCX nav and OPF2 metadata
- `obfuscated-fonts.epub` — IDPF font obfuscation

**Synthetic — real-world quirks:**
- `crlf-mixed.epub` — XHTML with mixed CR/LF/CRLF line endings
- `nfc-vs-nfd-hangul.epub` — mix of NFC + NFD Hangul (macOS-exported EPUBs frequently have NFD)
- `mojibake-declared.epub` — XHTML declared `<?xml encoding="euc-kr"?>` but actually UTF-8 bytes
- `vertical-writing.epub` — declared non-goal; fixture asserts the parser rejects cleanly with a clear "vertical writing not supported" warning

**Real (public-domain):**
- `real/gutenberg-kr-short.epub`, `real/gutenberg-en-short.epub` — small Project Gutenberg EPUBs (curated by hand)
- `real/wikisource-kr-classical.epub` — Wikisource Korean classical text with Hanja
- Two or three more added as we encounter real-world incompatibilities. **License manifest enforcement:** `fixtures/real/LICENSES.yaml` lists every `.epub` with `{ filename, source_url, license_spdx, attribution }`. A CI step (`scripts/check-fixture-licenses.ts`) walks `fixtures/real/` and fails the build if any `.epub` is missing from the manifest or any manifest entry references a missing file.

**Synthetic generator reproducibility:** every fixture in `fixtures/synthetic/` is produced by `scripts/build-fixtures.ts` from a pinned seed (`FIXTURE_SEED=0xEPUB`) using a pinned generator-version constant (`FIXTURE_GENERATOR_VERSION = 1`). Regenerating from the same seed + version produces byte-identical output (asserted in CI). Bumping the version requires a commit explaining the divergence and reviewing every fixture-based test snapshot.

**Visual regression budget:** Chromatic/Percy snapshots are scoped to `{ happy-path fixtures } × { mobile + desktop viewports } × { first, middle, last chapter }` — ~3 fixtures × 2 viewports × 3 chapters = 18 snapshots per build. Snapshot diffs require a CODEOWNERS approval on PR; the `docs/runbooks/visual-regression.md` runbook covers triage and "regenerate baseline" workflow.

**Security regression suite (synthetic):**
- `edge/zip-bomb.epub` (the 42.zip-style amplification), `edge/path-traversal.epub`, `edge/xxe-opf.epub`, `edge/billion-laughs.epub`, `edge/malicious-svg.epub`, `edge/drm.epub`, `edge/oversize-compressed.epub` (just exceeds 80 MB cap), `edge/oversize-uncompressed.epub` (just exceeds 200 MB cap), `edge/too-many-entries.epub` (>10 000 entries), `edge/polyglot-image.epub` (PNG that is also valid HTML), `edge/svg-with-script.epub`

---

## 10. Observability

- **Structured logs** from every server function (request id, project id, user id, duration, outcome). Vercel log drains forward to whatever observability stack we adopt. User-supplied fields (`title`, chapter `title`, filenames) have CR/LF stripped pre-log. Chapter `doc` content is classified sensitive PII and never enters logs/breadcrumbs.
- **Counters & timers** (platform metrics surface):
  - Pipeline: `import.duration`, `export.duration`, `epubcheck.duration`, `epubcheck.cache_hit_ratio`, `pending_sweeper.deletions`
  - Editor: `chapter.save.409_rate` (per-user), `autosave.queue_depth`, `idb_recovery_prompt.shown`
  - Schema: `chapters.doc_schema_version` distribution per project (detect migration backlog)
  - Storage: `blob.bytes_per_project` (detect storage growth before quotas trip), `assets.kind` histogram
  - Quality: `import.warnings_by_code` histogram (find serializer downgrade hotspots), `epubcheck.errors_by_code` histogram (drive fixture additions)
  - Concurrency: `export.superseded_rate`, `imports.awaiting_upload_age_p95`
- **Per-project & per-user epubcheck-runs-today** counters persisted in `validation_runs` (drives rate limit).
- **Error tracking** on every soft-fail path so we can spot widespread `legacy-2.epub` import warnings, etc. Errors include `request_id` for log correlation but exclude any chapter content.

---

## 11. Acknowledged debts and follow-ups

Split into two groups: **A — known debts the MVP carries** (call them out so they don't disappear), and **B — sub-projects out of scope** (deliberately deferred to other specs).

### 11.A Known debts in the MVP

The multi-reviewer pass surfaced these as below-the-line concerns. None block MVP, but each should appear on the team's debt backlog with an owner before launch. Specific numbers/policies are batched as Open Questions to the user (see §11.C).

| ID | Debt | Why it's not Critical/High | When it will bite |
|---|---|---|---|
| D1 | Backup / PITR for Postgres + Blob. No documented RPO/RTO. | Neon has PITR; Vercel Blob has redundancy. Default platform behavior is acceptable for MVP. | First customer-visible data-loss incident. Need: nightly logical PG dump to Blob, Blob inventory manifest, restore runbook. |
| D2 | Multi-region. Fluid Compute is multi-region, but Neon + Blob are single-region per store. | Single-region latency is acceptable for an MVP serving primarily KR authors. | When Apple-Books-grade reader-app latency matters globally, or when the collab sub-project needs read-replicas. Action: pin a primary region in `vercel.ts` + Neon project config. |
| D3 | Marketplace lock-in escape hatch. | Neon + Blob are Marketplace; `project-store` is the only Postgres caller and `asset-store` is the only Blob caller, so the seam is in place. | If we ever migrate to another Marketplace Postgres / S3-compatible store, only those two modules change. Recorded; no other action needed. |
| D4 | Deletion cascade fully defined. | A project delete triggers a cascade today, but the exact ordering (sync vs sweeper-driven for blobs, validation rows, etc.) is implementation-defined. | First "I deleted my project but the .epub is still in Blob" report. Action: spec a deletion runbook before launch — sync delete of PG rows, soft-delete of blobs picked up by sweeper. |
| D5 | Schema-version downgrade. | §3.5 declares versions monotonic-forward-only and the load path rejects future docs loudly. Rollbacks across schema bumps are deployment-pipeline decisions. | Anytime we roll back across a schema bump. Action: deployment checklist requires schema-bump rollbacks be paired with a backwards-migration shim. |
| D6 | Cross-browser matrix. | Playwright tests run chromium + webkit. Firefox/edge not tested. | When a Safari/iPad-Pro author files a bug. Action: add Firefox channel to CI when first non-Chromium issue surfaces. |
| D7 | Performance budgets. | No quantified targets (typing-latency p95, 1000-chapter export wall time). | When perf regresses silently. Action: §11.C question to user. |
| D8 | Accessibility scope. | axe-core is wired up (§9.1) but pass/fail thresholds not pinned. | When an accessibility audit is required for a customer. Action: §11.C question to user. |
| D9 | "Cleanly opens in Apple Books / Calibre / Google Play Books" acceptance script. | Listed as §1.1 goal; Calibre headless CLI smoke can be automated, but a written pass/fail script doesn't exist. | First "looks broken in Apple Books" bug. Action: §11.C question to user, then write the script. |
| D10 | Right-to-deletion compliance. | We persist autosaves, source `.epub`, exports, and PG PITR backups. A "delete my account" workflow isn't designed. | First privacy request / GDPR-style customer. Action: §11.C question to user, then design when the Auth sub-project lands. |
| D11 | Supply-chain monitoring. | Dependencies pinned via lockfile and Renovate is enabled (§7), but `epubcheck` upgrade cadence and JVM-CVE response runbook aren't pinned. | First epubcheck CVE that affects us. Action: §11.C question. |
| D12 | `epubcheck-runner` back-pressure / failure budget. | The isolated function has no timeout/retry contract for crashes mid-validation; an `exports` row could be stuck in `'validating'` forever. | First production hang. Action: spec a max-run timeout (e.g. 90 s) and a single retry; after the retry, set `validation.status = 'failed'` with a structured error and let the user re-trigger. |
| D13 | `chapters.position` reorder transaction shape. | `unique(project_id, position)` + gapped positions assumes single-writer reorders. Two tabs both reordering, or `chapter-ops.reorder` racing with `chapter.save`, can hit unique-violations mid-batch. | First multi-tab reorder bug. Action: `chapter-ops.reorder` takes a project-level advisory lock; documented separately from the OCC token. |
| D14 | Schema-migration ordering at scale. | A 1000-chapter project after a v1→v5 bump must forward-migrate every chapter on first read (lazy) or as a background job at deploy (eager). The export p95 target (§11.C) implies eager but it's not stated. | First post-bump perf regression. Action: pick lazy vs eager when v2 is designed. |
| D15 | `chapter_autosaves` Postgres byte growth. | Tiered retention bounds count, not bytes. 50 KB doc × ~25 retained × 1000 chapters × 1000 users = ~1.25 TB plausible. The 5 GB/user Blob quota doesn't cover Postgres `jsonb`. | First Neon storage-cost spike. Action: add a per-user PG bytes quota OR a tighter autosave-size cap when the issue surfaces. |
| D16 | Soft-deleted source `.epub` retention semantics. | §5.6 retains "while project is active". Soft-deleted ≠ active in a colloquial sense, but the spec is silent on whether the 30-day soft-delete window keeps the source archive. Today: source asset's `deleted_at` is set on soft-delete, so RLS hides it AND the sweeper would eventually clean it up post-hard-delete — same lifecycle as the rest of the project. Document this explicitly when the deletion runbook is written. | Privacy audit. Action: deletion-runbook authoring (D4). |
| D17 | Sweeper credentials. | Sweepers run under `service_admin` (§3.2) but the Blob credential is unspecified. Should be a service-scoped Blob token with delete-only capability, not the same one that mints upload tokens. | Operational incident. Action: split tokens when the sweeper module is implemented. |

### 11.B Out-of-scope sub-projects (other specs)

- **Auth sub-project** — sign-in/up, session lifetime, user lifecycle. This spec only assumes `current_user_id()` and `assertOwnership(...)` (§2.0).
- **Publisher review workflow** — read-only shares, approvals, comments. Will require RLS reshape from `owner_id` to `project_acl` (noted in §3.2).
- **Distribution pipeline** — push exported `.epub` to downstream stores.
- **Real-time collaboration / co-authoring** — replaces optimistic concurrency with CRDTs. The `chapters.version` column survives; the storage shape and RLS survive; the save endpoint changes.
- **Background-queued imports above 200 MB** — Vercel Queues / Workflow.
- **Brotli/Zopfli compression** options for export.
- **Cover image upload + cropping flow** — currently `/asset.create_upload` + manual crop client-side.
- **Search and global word-count** across a project.
- **ACE by DAISY** accessibility validation on exported EPUBs (separate from authoring-tool a11y).

### 11.C Resolved policy decisions (from open-questions pass)

| Concern | Decision |
|---|---|
| Backup key model & access | Platform-managed encryption-at-rest (Neon + Vercel defaults). Restore-to-scratch operations require **two-person approval** (operator + approver) — process documented in `docs/runbooks/restore.md`. |
| Signed-URL leak model | 15-minute signed URLs are acceptable as bearer tokens for MVP. Premium-manuscript flows can revisit by adding an authenticated streaming endpoint without changing the storage layout. |
| epubcheck sandbox | Confirmed: isolated Fluid Compute function with no DB/Blob credentials and outbound network disabled (already baked, Decision #26). |
| Account deletion | 30-day soft-delete → hard-delete cascade. Neon PITR retention configured to 5 days, giving a 35-day worst-case data lifetime after a deletion request. Restore-during-soft-delete is supported via the same two-person workflow. |
| Per-user account quotas (initial) | 20 active projects · **3 concurrent imports** (counted as `imports.status IN ('awaiting-upload','pending','parsing','persisting')`) · 30 exports/day · **5 GB total Blob storage** (counted INCLUDING outstanding `imports/_staging/` byte_size of non-terminal `imports` rows, so storage-exhaustion abuse via abandoned uploads is bounded) · 50 epubcheck runs/day (across all projects per user). Numbers are configurable; revisited when paid tiers ship. |
| Performance budgets (p95) | (a) Typing input-to-paint < **50 ms** on a 10 k-word chapter; (b) Export wall time < **30 s** on a 1 000-chapter book; (c) Live-preview re-render on chapter switch < **200 ms**. CI fails if any regresses by > 20%. |
| Accessibility | WCAG 2.1 AA on the editor UI. `axe-core` gate in CI fails the build on AA violations. ACE-by-DAISY for exports is post-MVP (§11.B). |
| Cross-browser matrix | Chromium + WebKit channels in Playwright (already in §9.1). Firefox added when first non-Chromium-specific bug ships. |
| epubcheck version policy | Pin 5.x latest. Quarterly upgrade review. False-positive triage assigned on a release rotation; KNOWN_WARNINGS.md is the system of record. |
| "Cleanly opens" acceptance | Each release: automated `ebook-convert` (Calibre headless) round-trip + manual checklist per reader app (no error dialog · first chapter renders · TOC navigable · cover visible) tracked in `RELEASE_CHECKLIST.md`. |
| Manuscript-as-PII | Sensitive PII. Already baked into §10. Adds: any internal restore-from-backup operation involving a customer manuscript triggers an audit log entry AND a user email notification before access. |
| Sweeper safety | The three-condition invariant in §3.3 (terminal status + 24 h age + advisory lock) is the contract. A regression test (long-running import + concurrent sweeper) is required (§9.1 row 5). |
| RLS unset behavior | `current_user_id()` raises (Decision #21, already in §3.2). Loud failure surfaces bugs in dev/CI; no silent zero-row exposure path. |
| Fixture provenance | Both `fixtures/synthetic/` and `fixtures/real/` (already in §9.2). |

### 11.D Still-open questions (round-2 leftovers; non-blocking)

These came out of the second review pass and don't block the MVP design, but should be revisited before launch:

- **Perf-gate rollback behavior.** `perf-regression` label currently blocks merge; should it auto-revert HEAD on `main` if a regression slips post-merge?
- **Chromatic/Percy cost ceiling.** Monthly snapshot budget + fixture-pruning policy not yet quantified.
- **Coverage / mutation testing floor.** No coverage threshold pinned (e.g. 80% on `chapter-codec`, `epub-build`); the test suite can decay silently.
- **Restore-from-backup drill cadence.** Quarterly? Annual? §11.C committed to the workflow but not the rehearsal frequency.
- **NFC/NFD fixture pass criteria.** Preserve verbatim on round-trip, or normalize to NFC at import? Either is reasonable; we have no decision yet.
- **`KNOWN_WARNINGS.md` review cadence.** Snapshot grows; periodic prune?
- **Audit log retention.** `audit_log` is append-only but unbounded. How long do we retain? Likely tied to a future compliance posture.

---

## 12. Decision log

| # | Decision | Rationale |
|---|---|---|
| 1 | Server-side EPUB pipeline (Approach B) | Single source of truth for packaging; `epubcheck` native; light client; future-proof for publisher collaboration. |
| 2 | ProseMirror JSON canonical, not XHTML | Clean versioning, room for future comments / track-changes; lossless round-trip with the serializer. |
| 3 | Hybrid editor layout (single canvas default, split toggle) | Web novel sessions are mostly prose-typing where preview is noise; polish passes need always-on view. |
| 4 | EPUB 2 auto-upgrade at import time, no legacy mode | Avoids a permanent forked code path. |
| 5 | Always-async import & export with status polling | One UX shape for both long operations; removes the timeout cliff entirely. |
| 6 | Idempotency keys derived from content sha256 | Safe retries and identical re-requests are free. |
| 7 | Staging-prefix uploads + sweeper for orphan cleanup | Eventually-consistent cleanup is more reliable than synchronous mid-failure rollback of Blob writes. |
| 8 | Source `.epub` retained while project is active | Enables "compare to original" and re-import on future serializer bugfixes. |
| 9 | `epubcheck` validation cache by file sha256 + daily per-project cap | Bounds CPU cost without breaking the validation UX. |
| 10 | Postgres RLS on top of application-level ownership checks | Defense-in-depth; database refuses on missing WHERE clause. |
| 11 | Ruby mark in MVP | Hanja/wuxia novels use it; cheap to keep; avoids "I can't write my historical novel" complaints. |
| 12 | Tiered autosave retention (1h / 24h / 7d + protected manual & pre-import-overwrite) | A typing burst cannot evict yesterday's known-good state. |
| 13 | Optimistic concurrency + IndexedDB crash buffer (not CRDTs) | MVP is single-author; CRDTs are needed only when real-time co-authoring lands. |
| 14 | DRM rejected; font obfuscation supported | We are not in the DRM business, but lossless round-trip of legitimately-obfuscated fonts matters. |
| 15 | Auth provider not chosen in this spec | Editor Core only needs `current_user_id()` and `assertOwnership(...)`. The Auth sub-project picks the Vercel Marketplace integration. |
| 16 | `validation_runs(project_id, run_date)` counter table | Persistent daily counter survives Fluid Compute instance churn; the §10 metrics-level counter is for observability, not enforcement. |
| 17 | Monotonic `version bigint` for OCC (not `updated_at`) | Same-millisecond races on `updated_at` would silently lose writes. `version` is incremented atomically inside the UPDATE's WHERE clause. |
| 18 | Two-step Blob upload + server-side re-hash | Direct-to-Blob upload keeps Fluid Compute out of the streaming path. Server-side re-hash defeats TOCTOU between upload and parse; upload-token revocation after re-hash makes the source bytes effectively immutable. |
| 19 | Server-side ProseMirror schema validation on every save | The client cannot be trusted with what reaches `jsonb`. Same validator runs on import stage 3 so all paths converge. |
| 20 | Denormalized `owner_id` on every RLS-protected table | Removes the `EXISTS(SELECT FROM projects...)` join from every authz check; single trigger keeps it in sync. Survives the publisher-collab reshape by becoming `project_acl_signature` under the same pattern. |
| 21 | `current_user_id()` raises when unset; pooler must be in session mode | Failing open is the worst RLS bug class. Loud failure surfaces the bug in dev/CI. |
| 22 | Split `chapter-serializer` into `chapter-codec` + `xml-adapter` + `chapter-migrations`; split `epub-build` into `opf-writer` + `nav-writer` + `epub-zip` | Each axis (codec, platform, version) evolves independently; no single god module. |
| 23 | Add `chapter-ops` domain layer between server functions and `project-store` | Reorder, draft-toggle, restore semantics are domain ops; `project-store` stays CRUD-only. |
| 24 | `validation_results` is server-internal-only | A by-hash client lookup would be a cross-tenant existence oracle. |
| 25 | Project-level `project_version` for export idempotency; one-active-with-supersede rule | A second `export.begin` with a fresher version supersedes the in-flight one rather than blocking the author behind stale work. |
| 26 | `epubcheck` runs in an isolated Fluid Compute function with no DB/Blob creds, network egress off | A worst-case JVM exploit cannot pivot to the data plane. |
| 27 | Preview origin = a genuinely separate Vercel project on a distinct eTLD+1 | Cookie scoping and CSP only work as defenses against the broadest XSS classes when the origins are different sites, not just different paths. |
| 28 | Account-level quotas (projects, concurrent imports, daily exports, total Blob bytes) | epubcheck's per-project cap was bypassable by creating many projects; per-user caps close that gap. |
| 29 | `canonicalizeXHTML()` shared by both XML adapters; round-trip tests assert canonical equality, not byte equality | Byte-equal across adapters is unachievable in practice (entity escaping, attribute order). Canonical equality is enforceable. |
| 30 | Sweeper invariant: terminal status + 24h age + advisory lock | Eliminates the slow-import-versus-sweeper race; doesn't add user-visible latency since the sweeper is daily. |
| 31 | Split `chapter-codec.validate()` into `validateShape` (pure) + `chapter-ops.validateReferences` (impure) | Preserves the "pure module" claim for `chapter-codec`. Reference cross-checks naturally belong to a domain layer with DB access. |
| 32 | Soft-delete schema (`deleted_at` on every owner-keyed table); RLS filters by default; trash hatch via `app.include_deleted` LOCAL setting | The §11.C 30-day soft-delete commitment was policy without schema; this closes the gap. |
| 33 | `WITH CHECK (owner_id = current_user_id())` + privileged-role-only `owner_id` UPDATE | Without this, RLS allows a user to set `owner_id` to a victim's UUID since they own the row. |
| 34 | Three Postgres roles: `editor_app` (FORCE RLS), `service_admin` (BYPASSRLS), platform-system (BYPASSRLS) | Background jobs (sweepers, autovacuum) cannot run under the user-facing role; explicit role discipline prevents accidental RLS leaks. |
| 35 | Superseded exports abort before stage 6; client UX auto-redirects to `supplanted_by` | No orphan blobs/assets rows; the author sees one continuous progress sequence. |
| 36 | SVG sanitize writes to a fresh path with a service credential, not an overwrite | Resolves the `allowOverwrite=false` + sanitize-rewrite contradiction. |
| 37 | `imports/_staging/` (renamed from `projects/_pending/`) | The prefix is operationally meaningful; future maintainers don't confuse it with "transient blobs that get deleted soon". |
| 38 | `audit_log` table with read-RLS to the affected user + service_admin | Manuscript-PII commitment in §11.C needs a substrate; this is it. |
| 39 | Perf-gate is two-condition (`p95 > budget` AND `median > 1.2× baseline`); CI runs on a self-hosted runner with N≥30 trials and trimmed mean | Single-condition gates flap; two-condition removes noise without hiding regressions. |
| 40 | `shouldOfferRestore()` decision matrix pinned in §6.2 (7 rows) | Spec-derived tests; no ambiguity about edge cases. |
| 41 | `chapter-codec.normalize()` test laws: idempotence + congruence + preservation, property-tested with fast-check | Without the laws, "round-trip preserves semantics" is vacuous. |
| 42 | `canonicalizeXHTML()` golden-tested for correctness, not just cross-adapter agreement | Without golden inputs, the parity test could pass on identically-wrong output. |
| 43 | `imports.unique(created_by, server_sha256) WHERE server_sha256 IS NOT NULL` + double-click reconciliation rule | Idempotent retry behavior on user double-click; constraint violation is caught and resolved without UX impact. |
| 44 | Preview CSP narrows `img-src`/`font-src` to `'self' https://assets.<eTLD+1> data: blob:`; `assets.<eTLD+1>` serves fonts with explicit CORS + CORP | Tracking-pixel beacon vector closed; `@font-face` still works in preview. |

---

## 13. Glossary

- **OPF** — Open Packaging Format. The XML manifest at the heart of an EPUB.
- **NCX** — Navigation Control file for XML. The EPUB 2 TOC format; superseded by `nav.xhtml` in EPUB 3.
- **Dublin Core** — A small set of metadata fields (title, creator, language, …) embedded in OPF.
- **epubcheck** — The official EPUB validator from the W3C / IDPF lineage; the de facto standard.
- **Ruby** — Inline phonetic annotation above (or beside) base text; common in Japanese furigana and Korean Hanja + Hangul pairings.
- **Media Overlays / SMIL** — EPUB 3 spec for synchronized audio narration. Excluded from MVP.
- **Fluid Compute** — Vercel's Node-on-microVM compute model that replaces the traditional one-request-per-instance serverless model. Functions can serve concurrent requests and stay warm.
