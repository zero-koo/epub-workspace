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
| `epub-parse` | `Buffer → Project` (pure). Reads zip + OPF + nav + XHTML, produces internal model. |
| `epub-build` | `Project → Buffer` (pure). Synthesizes container.xml, OPF3, nav.xhtml, chapter XHTML, zip. |
| `epub-validate` | Runs `epubcheck` (jar under Node) against a `.epub` buffer; returns structured issues. |
| `chapter-serializer` | ProseMirror JSON ↔ EPUB XHTML. **Shared between browser preview and server export.** Defined against a platform-agnostic `{ parseXML, serializeXML }` interface with node (`fast-xml-parser`) and browser (`DOMParser`) adapters. |
| `project-store` | Postgres adapter for projects, chapters, autosaves, imports, exports. Plain CRUD; no business logic. |
| `asset-store` | Vercel Blob adapter for binaries. |
| `epub-pending-sweeper` | Daily Vercel Cron. Deletes blobs under `projects/_pending/` older than 24 h that are not referenced by any `assets` row. Idempotent. |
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
  created_at      timestamptz
  updated_at      timestamptz

chapters                                       -- ordered list inside a project
  id                  uuid pk
  project_id          uuid → projects
  position            integer                   -- gapped (1024, 2048…) for cheap reorders
  title               text
  doc                 jsonb                     -- ProseMirror JSON
  doc_schema_version  integer NOT NULL DEFAULT 1
  word_count          integer                   -- cached
  is_draft            boolean DEFAULT false
  updated_at          timestamptz
  unique(project_id, position)

chapter_autosaves                              -- bounded version log
  id              uuid pk
  chapter_id      uuid → chapters
  doc             jsonb
  doc_schema_version integer
  saved_at        timestamptz
  source          text                          -- 'autosave' | 'manual' | 'pre-import-overwrite'

assets                                         -- manifest of Blob objects
  id              uuid pk
  project_id      uuid → projects
  kind            text                          -- 'cover' | 'image' | 'font' | 'source-epub' | 'export-epub'
  blob_path       text unique                   -- path inside Vercel Blob (private)
  content_type    text
  byte_size       bigint
  sha256          text
  created_at      timestamptz

imports
  id              uuid pk
  created_by      uuid → users                   -- owner of the import attempt; used by RLS while project_id is null
  project_id      uuid → projects nullable      -- null until persist stage completes
  source_blob_path text unique                  -- staging path for the uploaded .epub
  source_sha256   text                          -- idempotency key
  status          text                          -- 'pending'|'parsing'|'persisting'|'done'|'failed'
  warnings        jsonb                         -- collected during parse
  started_at      timestamptz
  finished_at     timestamptz nullable
  error           text nullable
  unique(created_by, source_sha256)             -- idempotency: identical retry returns existing row

exports
  id              uuid pk
  project_id      uuid → projects
  status          text                          -- 'pending'|'packaging'|'validating'|'done'|'failed'
  options         jsonb                         -- { include_drafts, validate, ... }
  asset_id        uuid → assets nullable        -- set when status='done'
  validation      jsonb                         -- { errors[], warnings[], status: 'pass'|'fail'|'skipped-by-user'|'skipped-rate-limited' }
  started_at      timestamptz
  finished_at     timestamptz nullable
  error           text nullable

validation_results                              -- global cache keyed on file hash
  sha256          text pk
  issues          jsonb                         -- structured epubcheck output
  ran_at          timestamptz

validation_runs                                 -- per-project daily run counter
  project_id      uuid → projects
  run_date        date                          -- YYYY-MM-DD in project owner's timezone (default UTC)
  run_count       integer NOT NULL DEFAULT 0
  primary key (project_id, run_date)
```

### 3.2 Row-Level Security

RLS is enabled on `projects`, `chapters`, `assets`, `chapter_autosaves`, `imports`, `exports` as defense-in-depth on top of application-level ownership checks.

- `projects` policy: `owner_id = current_user_id()` directly.
- All child tables: the policy checks that the row's `project_id` belongs to a project owned by `current_user_id()` (`EXISTS (SELECT 1 FROM projects p WHERE p.id = <table>.project_id AND p.owner_id = current_user_id())`). For `chapter_autosaves`, the join goes through `chapters → projects`.
- `imports` has a `project_id` that is `NULL` until persist completes; the policy additionally allows access when `imports.created_by = current_user_id()` (a column we add for this purpose).

`current_user_id()` resolves a session-scoped Postgres setting (`app.current_user_id`) that every request sets at the start of its transaction. Connection-pool poisoning is mitigated because the setting is `LOCAL`-scoped (cleared at transaction end).

### 3.3 Vercel Blob layout

All blobs private. The `project_id` segment is for operational clarity, **not** as a security boundary; authorization is enforced by the application + RLS (see §3.2, §7).

**Paths created by ongoing project edits** (assets uploaded via the editor, exports):

```text
projects/{project_id}/cover/{asset_id}.{ext}
projects/{project_id}/images/{asset_id}.{ext}
projects/{project_id}/fonts/{asset_id}.{ext}
projects/{project_id}/exports/{ts}-{asset_id}.epub
```

**Paths created by import** (assets stay at the staging path even after the import transaction commits; the path is the asset's permanent location):

```text
projects/_pending/{import_id}/source.epub
projects/_pending/{import_id}/images/{n}.{ext}
projects/_pending/{import_id}/fonts/{n}.{ext}
```

Blob paths are immutable references — promoting an asset to "final" means inserting an `assets` row that points at the staging path inside the import transaction (§5.2 stage 5). The `epub-pending-sweeper` cron only deletes `_pending/{import_id}/...` blobs that no `assets` row references AND that are older than 24 h, so blobs adopted by a committed import are safe; blobs from rolled-back imports get cleaned up eventually.

### 3.4 ProseMirror chapter schema (MVP)

**Nodes:** `doc`, `paragraph`, `heading` (levels 1–3), `hard_break`, `horizontal_rule` (scene break), `blockquote`, `ordered_list`, `bullet_list`, `list_item`, `image` (`src=asset_id`, `alt`, optional caption), `footnote` (inline mark with id → footnote_block at end-of-chapter).

**Marks:** `bold`, `italic`, `underline`, `strikethrough`, `ruby` (CJK phonetic annotation; used by Hanja/wuxia novels), `link` (href; sanitized at export).

**Excluded from MVP:** tables, code blocks, embedded video/audio, raw HTML, custom CSS classes.

### 3.5 Schema evolution

`chapters.doc_schema_version` records the version of the ProseMirror schema the doc was last written against. The `chapter-serializer` knows all historical versions and forward-migrates on read. A new node or removed mark bumps the version; existing docs continue to load.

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

Renders the current chapter via the browser adapter of `chapter-serializer` into a sandboxed iframe. The iframe is served from a **dedicated origin** (e.g. `preview.<host>`) and uses `sandbox` without `allow-scripts`. CSP on the preview origin blocks all script. See §7.

---

## 5. Import flow

### 5.1 Async pipeline

Authors drop an `.epub` (≤ 200 MB total uncompressed) into the library. The pipeline is always async — no synchronous mode — so timing and UX are predictable regardless of file size.

```text
Browser                                      Server
─────────                                    ──────
1. multipart upload .epub → projects/_pending/{import_id}/source.epub (Blob)
2. POST import.begin({ source_blob_path, source_sha256 })
                                             ┌──────────────────────────────────────┐
                                             │ Idempotency: if source_sha256 maps to │
                                             │ an existing 'done' import, return it. │
                                             │ Otherwise INSERT imports row,         │
                                             │ kick off async work, return import_id │
                                             └──────────────────────────────────────┘
3. poll/SSE import.status(import_id)
4. on done → render import report (chapters, warnings with deep links)
```

### 5.2 Server stages

Each stage updates `imports.status` so the client can render progress.

| # | Stage | Behavior | Failure mode |
|---|---|---|---|
| 1 | **Stream-open archive** | Stream-unzip into memory enforcing three caps: total uncompressed ≤ 200 MB, per-entry compression ratio ≤ 100×, entry count ≤ 10 000. Reject any entry whose normalized path escapes the archive root. Validate `mimetype` entry, container.xml. | Hard fail (zip bomb, path traversal, bad container). |
| 2 | **Read package** | OPF parsed with `fast-xml-parser` (`ignoreDeclaration: true`, `processEntities: false`, no DTD). Detect DRM via `META-INF/encryption.xml`: any non-obfuscation algorithm → hard-fail "DRM-protected, cannot import". Reject manifest items with the `remote-resources` property. | Hard fail. |
| 3 | **Convert chapters** | Each spine XHTML → ProseMirror JSON via `chapter-serializer` (node adapter). Lossy nodes are downgraded to `paragraph` and recorded as warnings. Strip MediaOverlays / fixed-layout metadata / scripted content with warnings. | Soft fail per chapter. |
| 4 | **Extract assets, de-obfuscate fonts** | Upload manifest entries to staging prefix `projects/_pending/{import_id}/...`. Apply IDPF + Adobe font de-obfuscation when `encryption.xml` declares it. SVG sanitized via DOMPurify with `USE_PROFILES: { svg: true, svgFilters: true }`. Unsupported MIME → skip + warn. | Soft fail per asset. |
| 5 | **Persist** | One Postgres transaction: insert `projects` (with `source_import_asset_id` pointing at the staging source.epub), `chapters` (with `doc_schema_version`), and `assets` rows recording the final blob paths (which remain at the `_pending` paths — paths are immutable refs, the sweeper only deletes paths *not* referenced by any `assets` row). Update `imports.status='done'`. | Hard fail: TX rollback. Orphaned blobs in `_pending/` are cleaned up by the daily sweeper. |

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

The original imported `.epub` stays in Blob at the staging path `projects/_pending/{import_id}/source.epub` (referenced from an `assets` row of `kind='source-epub'`, so the sweeper leaves it alone) while the project is active. It is deleted only when the project itself is deleted. This enables a future "compare to original" feature and lets us re-import on a future serializer bugfix.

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
                                       BEGIN TX, SELECT ... FOR UPDATE
                                          if base_version != updated_at → 409 stale
                                            UPDATE chapters SET doc=?, updated_at=now(), ...
                                            INSERT chapter_autosaves (source='autosave')
                                                  COMMIT
                                                  ↓
                                  toolbar indicator "Saved · 2 s ago"
```

### 6.2 Concurrency & crash recovery
- **Optimistic concurrency** via `chapters.updated_at`. Client sends the value it loaded; server rejects with 409 if it has changed. UI surfaces a non-destructive banner: "This chapter changed in another tab. Reload to continue or keep editing locally and merge."
- **IndexedDB crash buffer.** The pending doc is mirrored to IndexedDB on every transaction. On reopen, if the local doc is newer than the server's `updated_at`, prompt: "Restore unsaved changes from 14:32?"
- **Per-chapter saves** — a failure in one chapter does not block another. Metadata + cover changes use a separate `project.save` with the same pattern.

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

---

## 8. Export flow

### 8.1 Async pipeline (same shape as import)

```text
Browser                                      Server
─────────                                    ──────
1. Open Export dialog → choose options (include_drafts, validate)
2. POST export.begin(project_id, options)
                                             ┌──────────────────────────────────────┐
                                             │ Idempotency key =                     │
                                             │   sha256(project_id, project.updated_at, options) │
                                             │ Identical request returns existing    │
                                             │ export_id. One active export per      │
                                             │ project at a time.                    │
                                             └──────────────────────────────────────┘
3. poll/SSE export.status(export_id)
4. on done → show signed download URL + validation summary
```

### 8.2 Server stages

| # | Stage | Module | Notes |
|---|---|---|---|
| 1 | **Read** | `project-store` | Read-only PG TX snapshots project + chapters + assets. RLS enforces ownership. |
| 2 | **Serialize chapters** | `chapter-serializer` (node adapter) | Same code path as live preview. Forward-migrates docs older than current `doc_schema_version`. |
| 3 | **Package** | `epub-build` | Synthesizes `container.xml`, OPF3 (manifest + spine + Dublin Core), `nav.xhtml` (TOC + landmarks), pulls images/fonts from Blob. |
| 4 | **Zip** | `epub-build` | `mimetype` first, STORED (uncompressed, no extra fields); everything else DEFLATE. EPUB-spec-mandated layout. |
| 5 | **Validate** | `epub-validate` | sha256(buffer) keys `validation_results` cache. Miss → run `epubcheck` subject to per-project daily cap (default 50). Cap-hit → status `done`, validation `'skipped-rate-limited'`. |
| 6 | **Persist + return** | `asset-store`, `project-store` | Upload buffer to `projects/{id}/exports/{ts}-{asset_id}.epub`. Insert `assets` row. Update `exports.status='done'`. Return signed download URL (15-min TTL). |

### 8.3 Export options dialog
- **Include drafts** — chapters with `is_draft=true` are normally excluded from spine/nav. Off by default.
- **Validate with epubcheck** — on by default. Off → stage 5 skipped; download arrives faster.
- **Cover image** — auto-picked from the project's cover asset. No upload at export time.
- **Compression** — DEFLATE only in MVP.

### 8.4 Concurrency
- One active export per project at a time. Concurrent requests reuse the in-flight `export_id`.
- Reads from a snapshot — chapter edits after export starts do not affect the artifact.
- Calling `export.status` on a completed export mints a fresh signed download URL.

### 8.5 Exports list

Project view shows the last N exports with timestamp + validation summary; the author can re-download any of them while the underlying asset still exists.

---

## 9. Testing strategy

### 9.1 Layers

| Layer | Tool | What it proves |
|---|---|---|
| Pure modules (`epub-parse`, `epub-build`, `chapter-serializer`) | Vitest | Unit tests against fixture .epubs. Round-trip: `parse(buf) → build(...) → parse(...)` preserves semantics. |
| Serializer cross-platform parity | Vitest + jsdom + node | Same fixture doc serialized by browser adapter and node adapter → byte-identical XHTML. |
| Security regressions | Vitest | Zip bomb, path traversal, XXE OPF, billion laughs OPF, malicious SVG, DRM EPUB — each produces expected hard-fail or sanitized output. |
| Storage adapters (`project-store`, `asset-store`) | Vitest + ephemeral Neon branch + local Blob emulator | RLS verified by attempting cross-tenant queries. |
| Server functions (`import.*`, `export.*`, `chapter.save`) | Vitest + supertest-style invocation | Full pipelines including partial-failure recovery (PG rollback + sweeper leaves no orphans). |
| End-to-end | Playwright | (1) blank → type → export opens in Calibre; (2) import → edit → re-export round-trips; (3) tab crash mid-edit → reopen → recover prompt restores doc. |
| Validity (external) | `epubcheck` CLI | Every export-flow test asserts zero errors. An "expected warnings" snapshot is allowed but reviewed in PR. |
| Reader-app smoke | Manual on release | Sample export opens cleanly in Apple Books, Calibre, Google Play Books. Tracked in release checklist. |

### 9.2 Fixture EPUBs in the repository
- `minimal-3.epub` — smallest valid EPUB 3
- `multi-chapter-korean.epub` — 20+ chapters, Korean prose
- `with-images.epub` — embedded images and cover
- `with-ruby.epub` — Hanja + Hangul ruby annotations
- `legacy-2.epub` — EPUB 2 with NCX nav and OPF2 metadata
- `obfuscated-fonts.epub` — IDPF font obfuscation
- `edge/zip-bomb.epub`, `edge/path-traversal.epub`, `edge/xxe-opf.epub`, `edge/billion-laughs.epub`, `edge/malicious-svg.epub`, `edge/drm.epub` — security regression suite

---

## 10. Observability

- **Structured logs** from every server function (request id, project id, user id, duration, outcome). Vercel log drains forward to whatever observability stack we adopt.
- **Counters & timers** (via the platform's metrics surface): `import.duration`, `export.duration`, `epubcheck.duration`, `epubcheck.cache_hit_ratio`, `chapter.save.409_rate`, `pending_sweeper.deletions`.
- **Per-project epubcheck-runs-today** counter persisted in Postgres (drives the rate limit).
- **Error tracking** on every soft-fail path so we can spot widespread `legacy-2.epub` import warnings, etc.

---

## 11. Open follow-ups (post-MVP)

These are explicitly out of scope for this spec, but will be needed by adjacent sub-projects and should not be designed away by Editor Core choices.

- Real-time collaboration / co-authoring (would replace optimistic concurrency with CRDTs).
- Publisher review workflow (read-only project shares, approvals, comments).
- Distribution pipeline (push exported `.epub` to downstream stores).
- Background-queued imports above 200 MB (Vercel Queues).
- Brotli/Zopfli compression options for export.
- Cover image upload + cropping flow (currently assumed pre-uploaded as a cover asset).
- Search and global word-count across a project.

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

---

## 13. Glossary

- **OPF** — Open Packaging Format. The XML manifest at the heart of an EPUB.
- **NCX** — Navigation Control file for XML. The EPUB 2 TOC format; superseded by `nav.xhtml` in EPUB 3.
- **Dublin Core** — A small set of metadata fields (title, creator, language, …) embedded in OPF.
- **epubcheck** — The official EPUB validator from the W3C / IDPF lineage; the de facto standard.
- **Ruby** — Inline phonetic annotation above (or beside) base text; common in Japanese furigana and Korean Hanja + Hangul pairings.
- **Media Overlays / SMIL** — EPUB 3 spec for synchronized audio narration. Excluded from MVP.
- **Fluid Compute** — Vercel's Node-on-microVM compute model that replaces the traditional one-request-per-instance serverless model. Functions can serve concurrent requests and stay warm.
