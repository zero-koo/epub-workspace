# EPUB Editor Core — 아키텍처 설계

> 원본: `docs/superpowers/specs/2026-06-05-epub-editor-core-design.md`(2026-06-05, 삭제됨. `git show ebdf459:docs/superpowers/specs/2026-06-05-epub-editor-core-design.md` 로 볼 수 있다)을 옮겨 정리했다.
> 용어는 `CONTEXT.md`, 되돌리기 어려운 결정의 이유는 `docs/adr/`, 제품 요구와 정책 수치는 `docs/REQUIREMENTS.md` 에 있다.

---

## 1. 시스템 개요

```text
┌─────────────────────────── 브라우저 (TanStack Start 클라이언트) ───────────────────────────┐
│  편집기(TipTap/ProseMirror) · 챕터 사이드바 · 메타데이터 폼                                 │
│  미리보기 iframe ← chapter-codec + browser-xml-adapter (서버 왕복 없음)                    │
└───────────────────────────────────────────┬────────────────────────────────────────────────┘
                                            │ server function 호출 · Blob 직접 업로드(토큰)
┌───────────────────────────────────────────▼────────────────────────────────────────────────┐
│  Vercel Fluid Compute (TanStack Start server functions, Node.js 24 LTS)                   │
│  가져오기 파싱 · 내보내기 빌드 · 저장 · 에셋 입출력        epubcheck-runner(격리 함수)      │
└──────────────┬─────────────────────────────────────────────┬──────────────────────────────┘
               │ project-store (유일한 Postgres 호출자)        │ asset-store (유일한 Blob 호출자)
        ┌──────▼──────┐                                  ┌───▼────────────────┐
        │ Neon Postgres│                                  │ Vercel Blob (비공개)│
        └─────────────┘                                  └────────────────────┘
```

- **브라우저**는 편집기, 챕터 사이드바, 메타데이터 폼, 샌드박스 iframe 미리보기를 맡는다. 미리보기는 로컬에서 도는 JSON→XHTML 직렬화기로 렌더한다. 타이핑 지연에 서버 왕복이 없다.
- **서버**는 EPUB 파싱, EPUB 빌드, epubcheck 검증, 저장, 에셋 입출력을 맡는다(ADR-0001).

### 1.1 경계를 이렇게 둔 이유

- 편집기는 `.epub` 형식을 모르고 ProseMirror JSON 만 안다(ADR-0002). WYSIWYG 층은 단순하게 남고 EPUB 도구 사슬은 따로 진화한다.
- 미리보기와 내보내기가 직렬화기 하나를 함께 쓴다(ADR-0004). 작가가 미리보기에서 본 것이 내보낸 `.epub` 에 그대로 들어간다.
- 저장소는 모양으로 나뉜다(ADR-0003). 텍스트는 Postgres, 바이너리는 Blob.

---

## 2. 스택과 저장소

| 영역 | 선택 |
|---|---|
| 프론트엔드·서버 함수 | TanStack Start on Vercel |
| 컴퓨트 | Vercel Fluid Compute (Node.js 24 LTS) |
| 데이터베이스 | Neon Postgres (Vercel Marketplace) |
| 바이너리 | Vercel Blob, 비공개 버킷 |
| 백그라운드 작업 | Vercel Cron, 필요한 곳은 Vercel Queues 로 비동기 가져오기·내보내기 |
| 편집기 | TipTap (ProseMirror) |
| 마이그레이션 | 번호 붙은 SQL 파일, `drizzle-kit` 은 실행기로만(ADR-0017) |
| 테스트 | Vitest, `fast-check`, Playwright, axe-core, epubcheck CLI |

**Fluid Compute** 는 요청 하나에 인스턴스 하나를 쓰던 전통적인 서버리스 모델을 대신하는 Vercel 의 Node-on-microVM 모델이다. 함수가 동시 요청을 받고 따뜻하게 유지된다.

- **Neon Postgres** 에는 프로젝트, 챕터(`jsonb`), 메타데이터, 자동 저장 기록, 내보내기 큐, 검증 캐시를 둔다.
- **Vercel Blob** 에는 표지, 본문 이미지, 폰트, 가져온 원본 `.epub`, 내보낸 `.epub` 을 둔다.

---

## 3. 가정하는 인증 표면

Editor Core 는 인증을 소유하지 않는다. 별도 Auth 하위 프로젝트가 맡으며, Editor Core 가 가정하는 것은 다음뿐이다.

- 인증된 세션이 모든 서버 함수에 안정적인 `current_user_id`(UUID)를 주고, 요청마다 Postgres 설정 `app.current_user_id` 로 노출한다.
- 인증된 작가는 편집기 엔드포인트에 닿기 전에 `users` 행을 이미 가지고 있다.
- 가입·로그인·세션 수명은 이 문서의 범위가 아니다.

공급자는 Auth 하위 프로젝트가 Vercel Marketplace 인증 통합(예: Clerk) 중에서 고른다. Editor Core 코드는 `current_user_id()` 와 `assertOwnership(user_id, project_id)` 만 부르고 뒤에 어떤 공급자가 있는지 모른다. 공급자를 이 설계에서 고르지 않은 것은 의도다(ADR-0009).

Phase 1 은 `app.current_user_id` 를 픽스처 UUID 로 설정하는 테스트용 shim(`withSession(userId, fn)`)을 이음새로 쓴다.

---

## 4. 서버 모듈

모든 모듈은 프레임워크와 무관한 평범한 TypeScript 이고 따로 단위 테스트할 수 있다. 서버 함수는 이 모듈들을 부르는 얇은 조율자다.

| 모듈 | 책임 |
|---|---|
| `epub-parse` | `Buffer → Project`(순수). 파싱 파이프라인을 조율하고 `opf-reader`, `nav-reader`, `chapter-codec` 에 맡긴다. |
| `opf-reader` | OPF XML → `{ metadata, spine, manifest }`(순수). OPF2 ↔ OPF3 대응을 안다. |
| `nav-reader` | NCX 또는 `nav.xhtml` → 순서 있는 목차. 없으면 스파인과 제목으로 만든다. |
| `epub-build` | `Project → Buffer`(순수). 빌드 파이프라인을 조율하고 `opf-writer`, `nav-writer`, `epub-zip` 에 맡긴다. |
| `opf-writer` | `{ metadata, spine, manifest }` → OPF3 XML. |
| `nav-writer` | 목차 → `nav.xhtml`(랜드마크 포함). |
| `epub-zip` | 파일 사전 → `.epub` Buffer. `mimetype` 이 첫 항목, STORED, extra field 없음, 나머지는 DEFLATE. ZIP 배치 불변식을 소유한다. |
| `epub-validate` | 고정 버전 epubcheck jar 를 `.epub` 버퍼에 돌려 구조화된 이슈를 돌려준다. DB 자격 증명과 Blob 쓰기 토큰이 없는 격리 함수에서 돈다(ADR-0012). |
| `chapter-codec` | ProseMirror JSON ↔ EPUB XHTML. 브라우저 미리보기와 서버 내보내기가 함께 쓴다. 순수하며 `{ parseXML, serializeXML }` 어댑터를 주입받는다. 왕복 테스트용 정규화기 `normalize(doc)` 와 순수 모양 검사 `validateShape(doc)` 를 내보낸다. |
| `chapter-migrations` | `doc_schema_version` v1 → v2 → … 앞으로 가는 이전 사슬(ADR-0015). |
| `xml-adapter` | 두 구현. `node-xml-adapter`(`fast-xml-parser`, `ignoreDeclaration: true`, `processEntities: false`, DTD 없음)와 `browser-xml-adapter`(`DOMParser`/`XMLSerializer`). 둘 다 `{ parseXML, serializeXML, canonicalizeXHTML }` 를 내보낸다. |
| `chapter-ops` | 서버 함수와 `project-store` 사이의 도메인 층. 간격을 둔 위치로 순서 바꾸기, 초안 표시, 현재로 복원과 새 챕터로 복원, 분할 시 각주 무결성, `assets` 를 조회하는 `validateReferences(doc, project_id)`. |
| `project-store` | projects, chapters, autosaves, imports, exports, 검증 실행에 대한 Postgres 어댑터. 비즈니스 로직 없는 CRUD. 코드베이스의 유일한 Postgres 호출자(ADR-0003). |
| `asset-store` | 바이너리에 대한 Vercel Blob 어댑터. 업로드 토큰 발급 정책(§7.1, §8.1)을 소유한다. 유일한 Blob 호출자. |
| `epub-pending-sweeper` | 매일 도는 Vercel Cron. §5.3 의 세 조건을 만족하는 `imports/_staging/` Blob 을 지운다. 멱등. |
| `validation-cache-sweeper` | 매일 도는 Vercel Cron. 30일 넘은 `validation_results` 행을 지운다. |
| `autosave-retention-sweeper` | 매일 도는 Vercel Cron. 자동 저장 단계별 보존(§9.4)을 집행한다. |

워크스페이스는 pnpm 모노레포다. `packages/shared-types`(브랜드 UUID 와 DB 와 무관한 도메인 타입, 잎 패키지), `packages/project-store`, `packages/asset-store`, 그리고 Phase 4 에서 채울 `apps/editor` 가 있다. 두 스토어는 `shared-types` 에 기대고 서로에게 기대지 않는다.

---

## 5. 데이터 모델

### 5.1 Postgres 스키마

```text
users
  id              uuid pk
  email           text unique
  created_at      timestamptz

projects                                       -- 책 한 권
  id              uuid pk
  owner_id        uuid → users
  title           text
  language        text                          -- 예: 'ko'
  metadata        jsonb                         -- Dublin Core(title/language 는 별도 열):
                                                --   author, publisher, isbn(선택), description,
                                                --   subjects[], contributors[]
  cover_asset_id  uuid → assets nullable
  source_import_asset_id uuid → assets nullable -- 가져온 원본 .epub, 있으면
  project_version bigint NOT NULL DEFAULT 0     -- 챕터·메타데이터 저장마다 트리거가 올림. 내보내기 멱등용
  deleted_at      timestamptz nullable          -- 소프트 삭제. NULL = 활성, 값 있음 = 30일 뒤 영구 삭제 예정
  created_at      timestamptz
  updated_at      timestamptz

chapters                                       -- 프로젝트 안의 순서 있는 목록
  id                  uuid pk
  project_id          uuid → projects
  owner_id            uuid → users               -- RLS 속도를 위해 projects 에서 비정규화(트리거)
  deleted_at          timestamptz nullable       -- projects.deleted_at 비정규화(같은 트리거 계열)
  position            integer                   -- 간격을 둔 값(1024, 2048…)으로 싸게 순서 바꿈
  title               text
  doc                 jsonb                     -- ProseMirror JSON
  doc_schema_version  integer NOT NULL DEFAULT 1
  version             bigint NOT NULL DEFAULT 0  -- 단조 증가 OCC 토큰. UPDATE 마다 +1
  word_count          integer                   -- 캐시
  is_draft            boolean DEFAULT false
  updated_at          timestamptz                -- 사람에게 보여주는 용도뿐. 동시성 검사에 절대 쓰지 않음
  unique(project_id, position) WHERE deleted_at IS NULL

chapter_autosaves                              -- 상한 있는 버전 기록
  id              uuid pk
  chapter_id      uuid → chapters
  owner_id        uuid → users                   -- 비정규화(트리거)
  deleted_at      timestamptz nullable           -- 비정규화. 소프트 삭제된 프로젝트의 행은 RLS 가 숨김
  doc             jsonb
  doc_schema_version integer
  saved_at        timestamptz
  source          text                          -- 'autosave' | 'manual' | 'pre-import-overwrite'

assets                                         -- Blob 객체 목록
  id              uuid pk
  project_id      uuid → projects
  owner_id        uuid → users                   -- 비정규화(트리거)
  deleted_at      timestamptz nullable           -- 비정규화
  kind            text                          -- 'cover' | 'image' | 'font' | 'source-epub' | 'export-epub'
  blob_path       text unique                   -- 비공개 Vercel Blob 안의 경로
  content_type    text
  byte_size       bigint
  sha256          text
  created_at      timestamptz

imports
  id                  uuid pk
  created_by          uuid → users               -- project_id 가 null 인 동안 RLS 키
  project_id          uuid → projects nullable   -- 저장 단계가 끝나기 전까지 null
  source_blob_path    text unique                -- 올린 .epub 의 스테이징 경로
  client_sha256       text                       -- 토큰 발급 때 클라이언트가 주장한 해시
  server_sha256       text nullable              -- 업로드 뒤 서버가 다시 계산한 해시. import.begin 전까지 null
  byte_size           bigint                     -- 클라이언트가 선언한 크기(토큰 상한과 비교)
  status              text                       -- 'awaiting-upload'|'pending'|'parsing'|'persisting'|'done'|'failed'
  warnings            jsonb                      -- 파싱 중 모은 가져오기 경고
  upload_token_revoked boolean DEFAULT false     -- server_sha256 이 맞으면 true, 이후 쓰기 거부
  started_at          timestamptz
  finished_at         timestamptz nullable
  error               text nullable
  unique(created_by, server_sha256) WHERE server_sha256 IS NOT NULL  -- 서버 해시로 멱등

exports
  id              uuid pk
  project_id      uuid → projects
  owner_id        uuid → users                   -- 비정규화(트리거)
  deleted_at      timestamptz nullable           -- 비정규화
  status          text                          -- 'pending'|'packaging'|'validating'|'done'|'failed'|'superseded'
  options         jsonb                         -- { include_drafts, validate, ... }
  base_project_version  bigint                  -- 스냅샷 토큰(§10.3)
  asset_id        uuid → assets nullable        -- done 이고 밀려나지 않았을 때만 채워짐
  validation      jsonb                         -- { errors[], warnings[], status: 'pass'|'fail'|'skipped-by-user'|'skipped-rate-limited' }
  supplanted_by   uuid → exports nullable        -- superseded 일 때 새 내보내기를 가리킴
  started_at      timestamptz
  finished_at     timestamptz nullable
  error           text nullable

validation_results                              -- 파일 해시 키 전역 캐시
  sha256          text pk                       -- 서버 내부 전용. 클라이언트 경로에서 해시로 조회하지 않음
  issues          jsonb                         -- 구조화된 epubcheck 출력
  ran_at          timestamptz                   -- TTL 30일(스위퍼)

validation_runs                                 -- 프로젝트별 하루 실행 카운터
  project_id      uuid → projects
  run_date        date                          -- 소유자 시간대 기준 YYYY-MM-DD(기본 UTC)
  run_count       integer NOT NULL DEFAULT 0
  primary key (project_id, run_date)

audit_log                                       -- 추가만 하는 운영 감사 로그(원고 PII 정책)
  id              uuid pk
  occurred_at     timestamptz NOT NULL DEFAULT now()
  actor_role      text NOT NULL                 -- 'service_admin' | 'user' | 'system'
  actor_id        uuid nullable                 -- actor_role='user' 일 때 user_id
  target_user_id  uuid → users nullable         -- 데이터가 건드려진 작가
  target_resource text                          -- 'project' | 'export-epub' | 'source-epub' | ...
  target_id       uuid nullable
  action          text NOT NULL                 -- 'restore-from-backup' | 'soft-delete' | 'hard-delete' | 'transfer-ownership' | ...
  notes           jsonb                         -- 구조화된 맥락. 원고 내용은 넣지 않음
  -- RLS: 해당 작가(target_user_id = current_user_id())와 service_admin 만 읽음.
  -- INSERT 는 특권 역할만. UPDATE/DELETE 정책 없음(추가 전용).
```

### 5.2 행 수준 보안(RLS)과 역할

RLS 는 애플리케이션 소유권 검사 위에 겹치는 다층 방어다(ADR-0008). 대상은 `projects`, `chapters`, `assets`, `chapter_autosaves`, `imports`, `exports` 이고 `audit_log` 는 위의 별도 정책을 가진다.

**비정규화 `owner_id`.** 모든 자식 테이블이 `owner_id` 를 가진다. `projects.owner_id` 에서 `BEFORE INSERT/UPDATE` 트리거가 채우고, 애플리케이션은 자식 테이블의 `owner_id` 를 직접 쓰지 않는다. 모든 정책이 같은 상수 시간 술어 `owner_id = current_user_id()` 가 된다.

**테이블별 정책.**

- `projects`
  - `USING (owner_id = current_user_id() AND (deleted_at IS NULL OR current_setting('app.include_deleted', true) = 'true'))`
  - `WITH CHECK (owner_id = current_user_id())`. 추가로 `BEFORE UPDATE` 트리거가 `OLD.owner_id IS DISTINCT FROM NEW.owner_id` 를 거절한다. 예외는 `service_admin` 역할뿐이다(미래의 계정 이전 기능용, MVP 작가에게 노출하지 않음).
- `chapters`, `assets`, `chapter_autosaves`, `exports` — `USING (owner_id = current_user_id() AND deleted_at IS NULL)`, `WITH CHECK (owner_id = current_user_id())`.
- `imports` — `USING (created_by = current_user_id())`, `WITH CHECK (created_by = current_user_id())`. `awaiting-upload` 동안 `project_id` 가 null 이므로 `created_by` 로 건다. `created_by` 는 토큰 발급 때 정해진다.

**휴지통 탈출구.** 휴지통 목록과 휴지통에서 되살리기 트랜잭션만 `SET LOCAL app.include_deleted = 'true'` 를 쓴다. `LOCAL` 이라 요청 사이로 새지 않는다. 쓰기 경로와 자식 테이블 읽기는 이 플래그와 상관없이 삭제된 행을 보지 않는다(ADR-0014).

**소유권 이전.** MVP 에는 없다. 협업 하위 프로젝트에서 들어오면 `AFTER UPDATE OF owner_id ON projects` 연쇄 트리거가 같은 트랜잭션에서 chapters, assets, chapter_autosaves, exports 의 `owner_id` 를 모두 고쳐야 한다. 그러지 않으면 RLS 가 새 소유자에게서 옮긴 데이터를 잠시 숨긴다.

**역할(ADR-0008 결정 5).**

- `editor_app` — Fluid Compute 서버 함수. RLS `FORCE`. 모든 쿼리 전에 `SET LOCAL app.current_user_id`.
- `service_admin` — 스위퍼, 감사 로그 기록기, 소유권 이전 트리거, 백업 복원 도구. `BYPASSRLS`. 외부 네트워크 자격 증명 없음. 전용 스위퍼·크론 함수 안에서만 쓴다.
- Neon 플랫폼·시스템 역할 — autovacuum, 헬스 체크, 시작 시 풀 설정 점검. `BYPASSRLS`(플랫폼 기본값).

애플리케이션 풀은 `editor_app`(`DATABASE_URL_EDITOR`), 스위퍼 풀은 `service_admin`(`DATABASE_URL_ADMIN`)을 쓴다. 한 풀에 역할을 섞지 않는다.

**`current_user_id()` 의미.**

- 세션 범위 Postgres 설정 `app.current_user_id` 를 읽는다.
- 설정이 없거나 빈 문자열이면 `RAISE EXCEPTION 'app.current_user_id is not set'`. 조용히 열리지 않는다.
- 요청마다 트랜잭션 시작에서 `SET LOCAL` 로 설정하고 COMMIT/ROLLBACK 에서 사라진다.
- 편집기 연결의 Neon 풀링은 **세션 모드**여야 한다. 트랜잭션 모드면 연결 상태가 요청 사이로 샐 수 있다. 배포 불변식이며 시작 시 점검이 잘못된 풀러 설정을 바로 실패시킨다. 이 점검과 연결 재사용 회귀 테스트(§12.1)는 Phase 1 에서 만든다.

**앞으로의 호환(Publisher Collaboration).** 프로젝트 공유가 들어오면 `owner_id = current_user_id()` 정책은 `EXISTS (SELECT 1 FROM project_acl …)` 로 바뀌고, 비정규화 열은 같은 트리거 패턴의 `project_acl_signature` 로 옮겨 간다. 호출자가 v1 단일 소유자 모양에 기대지 않게 한다.

### 5.3 Vercel Blob 배치와 스테이징 스위퍼

모든 Blob 은 비공개다. 경로의 `project_id` 는 운영상 알아보기 위한 것이지 보안 경계가 아니다. 권한은 애플리케이션과 RLS 가 집행한다.

**편집 중 생기는 경로**(편집기에서 올린 에셋, 내보내기):

```text
projects/{project_id}/cover/{asset_id}.{ext}
projects/{project_id}/images/{asset_id}.{ext}
projects/{project_id}/fonts/{asset_id}.{ext}
projects/{project_id}/exports/{ts}-{asset_id}.epub
```

**가져오기가 만드는 경로.** 임시 접두사 `_staging/` 에 올리고, 저장 단계(5단계)에서 `assets` 행이 같은 경로를 영구 위치로 기록한다.

```text
imports/_staging/{import_id}/source.epub          -- 업로드·파싱 중(버려지면 스위퍼 대상)
imports/_staging/{import_id}/images/{n}.{ext}
imports/_staging/{import_id}/fonts/{n}.{ext}
```

`_staging/` 은 운영상 의미가 있다. 어떤 `assets` 행도 가리키지 않는 `imports/_staging/` Blob 은 정리 후보다. 5단계가 커밋된 뒤에도 Blob 은 `imports/_staging/` 아래에 남는다. Blob 경로는 불변 참조이고 경로를 바꾸려면 복사(비용)나 지우고 다시 만들기(경합)가 필요하기 때문이다. 공개 참조는 `assets` 행의 경로이며 디렉터리 이름은 내부 구현 세부다. 이름만 보고 "곧 지워질 Blob" 이라고 여기면 안 된다(ADR-0007).

`epub-pending-sweeper` 는 다음 **세 조건이 모두 참**일 때만 `imports/_staging/{import_id}/...` Blob 을 지운다.

1. 어떤 `assets` 행도 그것을 가리키지 않는다.
2. 해당 `imports.status` 가 종료 상태다. `'failed'`, 또는 `project_id IS NULL` 인 `'done'`(아무것도 만들지 않은 가져오기), 또는 `imports` 행이 아예 없음.
3. `imports.started_at`(또는 Blob 의 `uploaded_at` 중 나중 것)이 24시간보다 오래되었다.

지우기 전에 `import_id` 별 Postgres advisory lock 을 잡는다. 곧 `assets` 행을 넣으려는 5단계 트랜잭션과 경합하지 않는다. 22시간짜리 병적인 파싱도 스테이징 Blob 을 잃지 않는다.

### 5.4 챕터 스키마(MVP)

- **노드**: `doc`, `paragraph`, `heading`(1–3단계), `hard_break`, `horizontal_rule`(장면 전환), `blockquote`, `ordered_list`, `bullet_list`, `list_item`, `image`(`src=asset_id`, `alt`, 선택 캡션), `footnote`(id 를 가진 인라인 마크 → 챕터 끝 `footnote_block`).
- **마크**: `bold`, `italic`, `underline`, `strikethrough`, `ruby`(한자 위 한글 등 CJK 읽기 표기), `link`(href, 내보낼 때 정화).
- **MVP 에서 뺀 것**: 표, 코드 블록, 임베디드 비디오·오디오, 원시 HTML, 사용자 CSS 클래스.

### 5.5 스키마 진화

`chapters.doc_schema_version` 은 문서가 마지막으로 쓰인 ProseMirror 스키마 버전이다. `chapter-migrations` 가 `v1 → v2 → …` 사슬을 갖고 읽을 때 앞으로 이전한다. 노드를 더하거나 마크를 빼면 버전이 오르고 기존 문서는 계속 열린다. 버전은 앞으로만 간다. 서버가 v1–v4 만 알면 `doc_schema_version = 5` 문서는 "클라이언트가 오래되었습니다. 새로고침하세요" 오류로 거절한다. 스키마를 올린 배포를 넘는 롤백은 안전하지 않으며 배포 파이프라인과 함께 계획한다(ADR-0015).

### 5.6 문서 크기 상한과 미래의 분할

- 챕터 문서 하나는 **직렬화 JSON 2 MB, 텍스트 250 000자(약 5만 단어)** 가 상한이다. `chapter-codec.validateShape()` 가 집행한다(§9.3). 넘으면 저장을 거절하고 UI 가 챕터를 나누라고 안내한다.
- 보통 웹소설 챕터는 3–10 k 단어, JSON 15–50 KB 라 상한은 현실 내용의 여러 배다. 상한은 `jsonb` UPDATE 지연과 저장 시 TOAST 동작을 묶어 두려고 있다.
- 평균 50 KB 문서 1 000 챕터 프로젝트는 `chapters.doc` 합계 약 50 MB 다. Postgres 에는 넉넉하다. 다음 병목은 내보내기 때의 스파인 OPF 합성이다(챕터 id 는 다 읽지만 문서는 읽지 않는다).
- **미래의 분할(MVP 밖, 계획 아님).** 2 MB 를 넘어야 할 필요가 생기면 `(chapter_id, position)` 키의 `chapter_blocks` 자식 테이블에 블록 단위 문서를 둔다. `chapter-codec` 은 이미 트리를 다루므로 저장소 리팩터링으로 끝난다.

---

## 6. 편집기 화면 구조

화면 요구사항은 `docs/REQUIREMENTS.md` §5.1 에 있다. 구조상 중요한 것만 적는다.

- 메타데이터와 내보내기는 모달이나 드로어로 열고 자기 라우트를 갖지 않는다. 챕터 맥락이 사라지지 않는다.
- 미리보기 창은 현재 챕터를 `chapter-codec` + `browser-xml-adapter` 로 렌더해 샌드박스 iframe 에 넣는다. iframe 은 별도 출처(`preview.<eTLD+1>`)에서 서빙하고 `allow-scripts` 없는 `sandbox` 를 쓴다. 미리보기 출처의 CSP 는 모든 스크립트를 막는다(ADR-0013, §11).

---

## 7. 가져오기 흐름

### 7.1 비동기 파이프라인

가져오기는 항상 비동기다(ADR-0006). 압축 업로드 상한은 **80 MB**, 파싱 중에는 압축 해제 상한(200 MB / 100배 / 항목 10 000개)이 걸린다.

```text
브라우저                                      서버
────────                                      ────
0. POST import.create_upload({ client_sha256, byte_size })
                                              @vercel/blob 클라이언트 토큰 발급:
                                                pathname = imports/_staging/{import_id}/source.epub
                                                allowOverwrite = false, addRandomSuffix = false
                                                maximumSizeInBytes = 80MB, validUntil = now + 10분
                                              INSERT imports (created_by, status='awaiting-upload', client_sha256)
                                              { import_id, upload_token } 반환
1. 토큰으로 Blob 에 .epub 바이트 PUT (경로·크기·만료는 Blob 이 집행)
2. POST import.begin({ import_id })
                                              올린 Blob 을 다시 스트리밍해 server_sha256 계산
                                              불일치: UPDATE imports SET status='failed', upload_token_revoked=true,
                                                      error='sha256 mismatch'. 파싱·작업자 없음.
                                                      Blob 은 §5.3 조건 2로 정리 대상. 클라이언트에 409 + 구조화된 이유.
                                              일치: 그 경로의 쓰기 토큰 무효화(사실상 불변)
                                              멱등: (created_by, server_sha256)가 이 작가의 'done' 가져오기에
                                                    맞으면 그 import_id 반환, 아니면 계속
                                              비동기 작업자 시작
3. import.status(import_id) 폴링 또는 SSE
4. done → 가져오기 보고서(챕터, 딥링크 달린 경고)
```

두 단계 업로드를 쓰는 이유는 ADR-0007 에 있다. 클라이언트가 Blob 에 바로 올려 서버가 80 MB 스트리밍을 하지 않고, 토큰이 경로·크기·만료를 묶어 남의 스테이징 Blob 을 덮을 수 없고, 서버 재해시가 업로드와 파싱 사이의 바이트 교체를 잡고, 멱등 키는 서버가 계산한 해시만 쓴다.

### 7.2 서버 단계

단계마다 `imports.status` 를 갱신해 클라이언트가 진행을 그린다.

| # | 단계 | 동작 | 실패 모드 |
|---|---|---|---|
| 1 | **아카이브 스트림 열기** | 메모리로 스트림 압축 해제하며 세 상한 집행. 압축 해제 합계 ≤ 200 MB, 항목별 압축률 ≤ 100배, 항목 수 ≤ 10 000. 정규화한 경로가 아카이브 루트를 벗어나는 항목 거절. `mimetype` 항목과 `container.xml` 검사. | 하드 실패(ZIP 폭탄, 경로 탈출, 잘못된 container). |
| 2 | **패키지 읽기** | OPF 를 `fast-xml-parser`(`ignoreDeclaration: true`, `processEntities: false`, DTD 없음)로 파싱. `META-INF/encryption.xml` 에 난독화가 아닌 알고리즘이 있으면 "DRM-protected, cannot import" 하드 실패(ADR-0016). `remote-resources` 속성을 가진 매니페스트 항목 거절. EPUB 2 → 3 변환(§7.3). | 하드 실패. |
| 3 | **챕터 변환** | 스파인의 XHTML 마다 `chapter-codec`(`node-xml-adapter`)으로 ProseMirror JSON 변환. 손실 노드는 `paragraph` 로 낮추고 경고. 미디어 오버레이, 고정 레이아웃 메타데이터, 스크립트 내용은 경고와 함께 제거. 변환 뒤 챕터마다 `validateShape(doc)`. `validateReferences` 는 5단계에서. | 챕터별 소프트 실패. |
| 4 | **에셋 추출, 폰트 난독화 해제** | 매니페스트 항목을 `imports/_staging/{import_id}/...` 에 올림. `encryption.xml` 이 선언하면 IDPF·Adobe 폰트 난독화 해제. SVG 는 DOMPurify `USE_PROFILES: { svg: true, svgFilters: true }` 로 정화. 지원하지 않는 MIME 은 건너뛰고 경고. | 에셋별 소프트 실패. |
| 5 | **저장** | Postgres 트랜잭션 하나. `projects`(`source_import_asset_id` 가 스테이징 `source.epub` 을 가리킴), `assets`(최종 경로 = 스테이징 경로), 그 다음 `validateReferences`, 그 다음 `chapters`(`doc_schema_version` 포함) 삽입. `imports.status='done'`. | 하드 실패, 트랜잭션 롤백. `imports/_staging/` 의 고아 Blob 은 매일 스위퍼가 정리. |

### 7.3 EPUB 2 → 3 내부 승격

2단계에서 NCX(`toc.ncx`)를 EPUB 3 `nav.xhtml` 로 바꾼다(NCX 가 없으면 스파인과 챕터 제목으로 만든다). OPF2 메타데이터를 OPF3 로 옮긴다(`<dc:creator opf:role>` → `<meta property="role">`). 변환이 끝나면 처음부터 EPUB 3 였던 프로젝트와 구별되지 않는다. 레거시 모드는 없다(ADR-0005).

### 7.4 중복 클릭과 재시도

작가가 "업로드"를 두 번 누르면 `import.create_upload` 두 번이 각각 다른 `import_id` 와 경로를 돌려준다. 두 업로드가 끝나고 두 `import.begin` 이 같은 `server_sha256` 을 계산한다.

- `imports SET server_sha256 = …` 을 먼저 한 쪽이 이긴다.
- 다른 쪽은 부분 유일 제약 `unique(created_by, server_sha256) WHERE server_sha256 IS NOT NULL` 에 걸린다. 위반을 잡아 두 번째 행을 `status='failed'`, `error='duplicate of <first_import_id>'` 로 표시하고(Blob 은 정리 대상) 첫 행의 `import_id` 를 돌려준다. 작가에게는 가져오기가 하나로 보인다.
- 첫 가져오기가 아직 끝나지 않았으면 두 번째 클라이언트는 돌려받은 `import_id` 로 첫 가져오기의 상태를 폴링한다.

### 7.5 원본 EPUB 보관

가져온 원본 `.epub` 은 프로젝트가 살아 있는 동안 스테이징 경로 `imports/_staging/{import_id}/source.epub` 에 남는다. `kind='source-epub'` 인 `assets` 행이 가리키므로 스위퍼는 건드리지 않는다. 프로젝트가 지워질 때만 지운다. 소프트 삭제 때 이 에셋의 `deleted_at` 도 설정되어 RLS 가 숨기고, 영구 삭제 뒤 나머지 프로젝트와 같은 수명주기로 정리된다(D16 에서 런북에 명시할 것).

---

## 8. 편집기 안 에셋 업로드(이미지, 폰트, 표지)

### 8.1 업로드 흐름

`.epub` 가져오기와 다른 흐름이다.

```text
1. POST asset.create_upload({ project_id, kind, content_type, byte_size, client_sha256 })
     assertOwnership(user, project_id)
     kind ∈ {cover, image, font}
     content_type 허용 목록:
       image: image/png|jpeg|webp|gif|svg+xml
       cover: image/png|jpeg|webp 만
       font:  font/woff2(eot/ttf/otf 불가)
     byte_size 상한: image ≤ 10 MB, cover ≤ 10 MB, font ≤ 2 MB
     토큰 범위: projects/{project_id}/{kind}/{id}, allowOverwrite=false, 만료 10분
2. 토큰으로 Blob 에 PUT
3. POST asset.finalize({ asset_id })
     바이트 재해시 → sha256 확인
     Content-Type 이 아니라 매직 바이트로 판별:
       PNG 89 50 4E 47 · JPEG FF D8 FF · WebP RIFF…WEBP · GIF GIF87a/GIF89a · WOFF2 77 4F 46 32
       SVG 는 XML 로 파싱되어야 하고 DOMPurify 로 정화
     래스터는 헤더만 디코드해 width*height > 50MP 면 거절(압축 해제 폭탄 방어)
     SVG 는 DOMPurify(USE_PROFILES:{svg:true, svgFilters:true}) 후 재직렬화하고,
       깨끗한 바이트를 서버 서비스 자격 증명으로 새 경로
       projects/{project_id}/images/{asset_id}-sanitized.svg 에 쓴다. 원래 경로는 같은 트랜잭션에서 지운다.
     업로드 토큰 무효화. 모든 검사를 통과한 뒤에만 정화된 경로를 가리키는 assets 행 INSERT
```

### 8.2 에셋 서빙

- 편집기는 서명된 Blob URL(15분 TTL, 내보내기와 같음)로 에셋을 읽는다.
- 에셋은 편집기 출처에서 서빙하지 않는다. 별도 eTLD+1 인 `assets.<eTLD+1>` 를 거치고, 모든 응답에 `X-Content-Type-Options: nosniff` 와 `Cross-Origin-Resource-Policy: cross-origin` 을 붙인다. 폴리글롯 파일이 편집기 출처에서 스크립트로 해석되지 않는다.
- **폰트**는 `Content-Disposition: attachment` 없이 서빙한다(`@font-face` 가 깨지므로). 대신 CORP `cross-origin` 과 명시적 `Access-Control-Allow-Origin: https://preview.<eTLD+1>`(`Vary: Origin`)로 미리보기 iframe 이 폰트를 읽게 한다. 이미지는 같은 CORP 헤더를 쓰고 `<img>` no-CORS 로드는 ACAO 없이 동작한다.
- ACAO 허용 목록은 `assets.<eTLD+1>/.well-known/...` 정책 파일로 정의해 감사 가능하게 둔다(ADR-0013).

---

## 9. 저장: 자동 저장과 버전 기록

### 9.1 저장 수명주기

```text
ProseMirror 변경 → 로컬 대기 문서 → 디바운스 800 ms 또는 마지막 저장 후 8 s 마감
                                          ↓
                       chapter.save({ chapter_id, doc, base_version })
                                          ↓ 서버
                       BEGIN
                       UPDATE chapters
                          SET doc=?, version=version+1, updated_at=now(), word_count=?
                        WHERE id=? AND version=:base_version
                       RETURNING version
                       -- 0행 → 409 stale, 클라이언트가 최신을 받음
                       INSERT chapter_autosaves (chapter_id, doc, doc_schema_version, source='autosave')
                       COMMIT
                                          ↓
                       툴바 표시 "Saved · 2 s ago"
```

챕터마다 따로 저장한다. 한 챕터의 실패가 다른 챕터를 막지 않는다. 메타데이터와 표지는 같은 패턴의 `project.save` 로 저장한다.

### 9.2 동시성과 복구 제안

- **낙관적 동시성**은 단조 증가 `chapters.version` 으로 한다(ADR-0010). 클라이언트는 불러온 값을 보내고 서버의 UPDATE 는 `version=:base_version` 일 때만 원자적으로 올린다. 0행이면 409 다. UI 는 파괴적이지 않은 배너를 띄운다. "This chapter changed in another tab. Reload to continue or keep editing locally and merge." `updated_at` 은 동시성 토큰으로 쓰지 않는다.
- **IndexedDB 복구 버퍼.** 대기 문서를 ProseMirror 트랜잭션(편집)마다 기반 `version` 과 함께 IndexedDB 에 비춘다. 다시 열 때 로컬 `version` 과 서버 `version` 이 다르면 "Restore unsaved changes from 14:32?" 를 묻는다. 판단은 순수 함수 `shouldOfferRestore({ localDoc, localVersion, localTs, serverDoc, serverVersion }) → boolean` 이 하며 아래 결정표가 그대로 테스트 케이스가 된다.

| localDoc | localVersion | serverDoc | serverVersion | 판단 |
|---|---|---|---|---|
| null | — | — | — | `false`(복원할 것 없음) |
| 있음 | null | 있음 | 아무 값 | `true`(한 번도 저장되지 않은 편집, 가장 강한 경우) |
| 있음 | V | 있음 | V | `false`(동기화됨, 저장 안 된 편집 없음) |
| 있음 | V | 있음 | V(값은 같지만 로컬 문서가 서버 문서와 다름) | `true`(마지막 저장 이후 저장 안 된 편집) |
| 있음 | V | 있음 | V+k(서버가 앞섬) | `true` + "다른 탭·기기가 더 새 변경을 저장했다" 알림. 복원은 `source='manual'` 자동 저장 기록을 새로 남겨 로컬 작업을 잃지 않게 한다 |
| 있음 | V | 있음 | V−k(단조 증가에서는 불가능) | `true` + 구조화된 이상 로그. UX 는 V+k 와 같게 |
| 있음 | V | null(서버 행 없음) | — | `true` + "다른 기기에서 프로젝트가 삭제되었다. 새 프로젝트로 복원할까?" |

### 9.3 서버 측 문서 검사

클라이언트는 `jsonb` 에 무엇이 들어갈지 믿을 수 없다. 검사는 매 저장마다 돌고, 가져오기 3단계 출력에도 같은 검사기가 돌아 모든 경로가 모인다(§15 #19). 검사는 `chapter-codec` 을 순수하게 두려고 모양 검사와 참조 검사 두 단계로 나뉜다(ADR-0004). 용어집의 검증(epubcheck)과 다르다.

**A 단계, 모양 검사 — `chapter-codec.validateShape(doc)`(순수).** `chapter.save`, `project.save`, 가져오기 3단계 출력에 돈다.

- **스키마 집행** — §5.4 밖의 노드·마크 타입을 거절한다. 모르는 타입이 조용히 왕복하지 않는다.
- **속성 허용 목록(모양만)** — `link.href` 는 `^(https?:|mailto:)`(대소문자 무시)여야 한다. `javascript:`, `data:` 등은 거절. `image.src` 는 문법상 유효한 UUID 여야 한다(다른 테이블 소속 여부는 B 단계).
- **상한** — 직렬화 JSON ≤ 2 MB, 중첩 깊이 ≤ 32, 텍스트 합계 ≤ 250 000자. 넘으면 거절하고 UI 가 챕터를 나누라고 안내.
- **프로토타입 오염 방어(구체 계약)** — 파서는 이름이 `__proto__`, `constructor`, `prototype` 인 키를 값 타입, 컨테이너가 배열인지 객체인지와 상관없이 모든 깊이에서 무조건 제거한다. 출력 객체는 `Object.create(null)` 뿌리라 오염된 `Object.prototype` 을 상속하지 않는다. 반드시 실패해야 하는 테스트 입력:
  - `{"attrs": {"__proto__": {"polluted": true}}}`
  - `{"content": [{"attrs": {"constructor": {"prototype": {"x": 1}}}}]}`
  - `[{"__proto__": [{"foo": 1}]}]`(배열 컨테이너)
  - `{"attrs": {"prototype": {"y": 2}}}`(평범한 객체의 문자열 키 prototype)
- **루비·각주 무결성** — `footnote` 마크 id 는 같은 문서의 `footnote_block` 을 가리켜야 한다. 고아 참조는 거절.

**B 단계, 참조 검사 — `chapter-ops.validateReferences(doc, project_id)`(DB 조회).** `validateShape` 뒤에 돈다.

- 모든 `image.src` UUID 를 `assets.project_id = project_id AND assets.kind IN ('image','cover')` 인 행과 대조한다. 고아 참조는 거절.
- 가져오기에서는 5단계 트랜잭션 안에서 `assets` 삽입 뒤, `chapters` 삽입 전에 돈다. 실패하면 롤백.
- `chapter.save` 에서는 저장 트랜잭션 안에서 UPDATE 의 `RETURNING` 뒤에 돈다. 실패하면 롤백하고 고아 참조 목록을 구조화된 오류로 돌려준다.

Postgres 에 커밋된 모든 문서는 두 단계를 통과했다.

### 9.4 단계별 보존

`autosave-retention-sweeper` 가 매일 집행한다. 정책 수치는 `docs/REQUIREMENTS.md` §5.5 에 있다(최근 1시간 전부, 24시간은 시간당 하나, 7일은 하루 하나, `manual`·`pre-import-overwrite` 는 지우지 않음).

---

## 10. 내보내기 흐름

### 10.1 비동기 파이프라인(가져오기와 같은 모양)

```text
브라우저                                      서버
────────                                      ────
1. 내보내기 대화상자에서 옵션 선택(include_drafts, validate)
2. POST export.begin(project_id, options)
                                              projects.project_version 을 읽어 새 행의 base_project_version 으로
                                              멱등 키 = sha256(project_id, base_project_version, options)
                                              같은 키 → 기존 export_id, 새 키 → §10.3 밀어내기 규칙
3. export.status(export_id) 폴링 또는 SSE
4. done → 서명된 다운로드 URL + 검증 요약
```

### 10.2 서버 단계

| # | 단계 | 모듈 | 메모 |
|---|---|---|---|
| 1 | **읽기** | `project-store` | 읽기 전용 트랜잭션이 project, chapters, assets 를 스냅샷. RLS 가 소유권 집행. |
| 2 | **챕터 직렬화** | `chapter-codec`(`node-xml-adapter`). 먼저 `chapter-migrations` 가 오래된 `doc_schema_version` 문서를 이전 | 미리보기와 같은 코드 경로. |
| 3 | **패키징** | `epub-build` | `container.xml`, OPF3(매니페스트, 스파인, Dublin Core), `nav.xhtml`(목차, 랜드마크) 합성. Blob 에서 이미지·폰트를 가져옴. 초안 챕터는 옵션이 꺼져 있으면 스파인·목차에서 뺌. |
| 4 | **압축** | `epub-zip` | `mimetype` 이 첫 항목, STORED(무압축, extra field 없음), 나머지는 DEFLATE. |
| 5 | **검증** | `epub-validate` | `sha256(buffer)` 로 `validation_results` 캐시 조회(서버 내부 전용, 클라이언트는 자기 `export_id` 로만 검증 결과를 봄). 없으면 프로젝트별 하루 상한(기본 50) 안에서 epubcheck 실행. 상한에 걸리면 status `done`, 검증 `'skipped-rate-limited'`. 옵션이 꺼져 있으면 건너뜀(`'skipped-by-user'`). |
| 6 | **저장과 반환** | `asset-store`, `project-store` | 버퍼를 `projects/{id}/exports/{ts}-{asset_id}.epub` 에 올림. `assets` 행 삽입. `exports.status='done'`. 서명된 다운로드 URL(15분 TTL) 반환. |

### 10.3 동시성과 멱등성

ADR-0011 의 요약.

- **멱등 키** = `sha256(project_id, base_project_version, options)`. `project_version` 은 챕터·메타데이터 저장마다 오르는 프로젝트 단위 카운터다(`chapters.version` 과 별개).
- **스냅샷 읽기.** `base_project_version = V` 에서 시작한 내보내기는 그 스냅샷만 읽는다. 진행 중 편집은 결과물에 영향이 없다.
- **프로젝트당 진행 중 하나.** 진행 중일 때 두 번째 `export.begin` 이 오면
  - 같은 `base_project_version` 과 같은 `options` → 기존 `export_id` 반환(새 작업 없음).
  - 다른 `base_project_version` 또는 다른 `options` → 진행 중 내보내기를 `'superseded'` 로 바꾸고 새 내보내기를 시작. `INSERT … ON CONFLICT (project_id) WHERE status IN ('pending','packaging','validating') DO UPDATE SET status='superseded', supplanted_by=:new_id RETURNING …` 다음에 새 `INSERT` 하나로 구현할 수 있다.
- **밀려났을 때 작업자 동작.** 작업자는 단계마다 `exports.status` 를 확인하고 `'superseded'` 를 보면 6단계 전에 멈춘다. Blob 업로드도, `assets` 행도, 고아 결과물도 없다. 경합으로 6단계를 이미 커밋했다면 같은 트랜잭션 안의 바로 다음 확인이 업로드와 `assets` 행을 롤백한다. 그래서 밀려난 내보내기의 `asset_id` 는 언제나 `NULL` 이다.
- **상태 조회.** 끝난 내보내기에 `export.status` 를 부르면 새 서명 URL(15분 TTL)을 발급한다. 밀려난 내보내기는 `{ status: 'superseded', supplanted_by: <new_export_id> }` 를 돌려준다.
- **클라이언트 계약.** 밀려난 내보내기를 폴링하던 클라이언트는 진행 UI 를 `supplanted_by` 로 **자동으로 옮겨** 계속 폴링해야 한다. 작가에게는 두 번째 클릭이 첫 번째를 흡수한 하나의 진행으로 보인다.
- **중복 클릭.** 같은 `base_project_version` 과 `options` 로 빠르게 두 번 부르면 키가 같아 두 번째가 첫 번째 `export_id` 를 받는다. 밀어내기는 일어나지 않는다.

---

## 11. 보안 경계

| 위협 | 완화 |
|---|---|
| ZIP 폭탄·압축 해제 증폭 | 스트림 압축 해제. 압축 해제 합계 > 200 MB, 또는 항목 압축률 > 100배, 또는 항목 > 10 000 이면 거절. `42.zip` 픽스처로 테스트. |
| ZIP 항목 경로 탈출 | 정규화한 경로에 `..` 가 있거나 아카이브 루트를 벗어나면 거절. |
| XXE·billion laughs·외부 엔티티 | 모든 XML 을 `fast-xml-parser`(`ignoreDeclaration: true`, `processEntities: false`)로 파싱. DTD 미지원. 악성 `<!DOCTYPE>` 입력은 예외를 던져야 함(단위 테스트). |
| SVG 를 통한 XSS | 저장 전 모든 SVG 를 DOMPurify `USE_PROFILES: { svg: true, svgFilters: true }` 로 정화. 편집기 업로드는 정화본을 새 경로에 씀(§8.1). 래스터화는 편집증 모드용 선택지. |
| 미리보기 iframe XSS | 미리보기는 별도 Vercel 프로젝트, 별도 eTLD+1(`preview.<eTLD+1>`). iframe `sandbox` 에 `allow-scripts` 없음. 편집기 세션 쿠키는 편집기 eTLD+1 범위라 미리보기에서 읽을 수 없음. CSP 는 ADR-0013 참고(`img-src`/`font-src` 를 `'self' https://assets.<eTLD+1> data: blob:` 로 좁혀 `validateShape` 를 우회한 문서의 추적 픽셀도 막음). |
| 매니페스트 원격 URL(SSRF) | 가져오기 2단계에서 거절. 서버는 외부 URL 을 가져오지 않음. |
| DRM 우회 시도 | 난독화가 아닌 알고리즘의 `encryption.xml` 은 거절. DRM 을 파헤치거나(우회 시도) 떼지 않음(ADR-0016). |
| 다중 테넌트 격리 | 모든 서버 함수에서 `assertOwnership(user, project_id)`. 다층 방어로 Postgres RLS(§5.2, ADR-0008). |
| Blob 권한 | 모든 Blob 비공개. 서버 함수가 인증된 세션에 묶인 15분 서명 URL 을 돌려줌. 경로만으로는 보안 경계가 아님. 15분 서명 URL 은 MVP 에서 bearer 토큰으로 받아들임(`docs/REQUIREMENTS.md` §6). |
| Blob 직접 업로드 토큰 | 토큰은 특정 경로, 최대 크기, 덮어쓰기 금지, 무작위 접미사 금지, 10분 만료로 묶임. 서버가 업로드 뒤 재해시하고 파싱 전에 쓰기 토큰 무효화(TOCTOU 방어). 멱등 키는 서버 해시만(ADR-0007). |
| 서버 측 ProseMirror 문서 검사 | 매 저장과 가져오기 3단계 출력에 `validateShape`, 그 뒤 `validateReferences`(§9.3). 노드·마크 허용 목록, `link.href` 스킴 허용 목록, `image.src` 는 같은 프로젝트 에셋의 UUID, 2 MB / 깊이 32 / 25만 자 상한, 프로토타입 오염 안전 파싱. |
| 편집기 에셋 업로드 검사 | 매직 바이트 판별, MIME 허용 목록, 종류별 크기 상한, 래스터 50 MP 상한, SVG DOMPurify(§8.1). 별도 `assets.<eTLD+1>` 출처에서 `nosniff` 로 서빙(§8.2). |
| epubcheck JVM 격리 | `epubcheck-runner` 는 DB 자격 증명, Blob 쓰기 토큰 없이 `NODE_OPTIONS`·함수 환경으로 외부 네트워크를 끈 별도 함수. RPC 로 버퍼를 받아 이슈를 돌려줌(ADR-0012). |
| 계정 단위 남용 | 활성 프로젝트, 동시 가져오기, 하루 내보내기, 총 Blob 바이트, 하루 epubcheck 실행에 작가 단위 상한(`docs/REQUIREMENTS.md` §7). epubcheck 는 프로젝트별·작가별 상한을 함께 걸어 프로젝트를 많이 만들어 우회할 수 없음. |
| ProseMirror JSON DoS | §9.3 의 상한과 프로토타입 키 제거. |
| 로그 주입·원고 개인정보 | 프로젝트 `title`, 챕터 `title`, `metadata.author`, 원래 파일 이름은 구조화 로그 전에 CR/LF 제거. 챕터 `doc` 내용은 민감 개인정보로 분류해 로그, Sentry breadcrumb, 오류 추적 페이로드에 절대 넣지 않음. |
| 공급망 | `epubcheck.jar`, `fast-xml-parser`, `DOMPurify`, `@vercel/blob`, ProseMirror 패키지는 lockfile 로 고정. Renovate 는 보안 업데이트만 자동 머지, 메이저 업그레이드는 PR 리뷰. `epubcheck` jar 의 sha256 을 레포에 커밋하고 빌드 때 검증. |

---

## 12. 테스트 전략

### 12.1 층

| 층 | 도구 | 증명하는 것 |
|---|---|---|
| 순수 모듈(`epub-parse`, `epub-build`, `chapter-codec`, `chapter-migrations`) | Vitest + `fast-check`(속성) | 왕복 `normalize(parse(build(parse(buf)))) === normalize(parse(buf))`. `normalize()` 자체는 세 법칙으로 테스트. (1) 멱등 `normalize(normalize(x)) === normalize(x)`, (2) 의미 동치와 합동 `eq(a,b) ⇒ normalize(a) === normalize(b)`, (3) 보존 `eq(x, normalize(x))`. §5.4 스키마 위의 fast-check 생성기로 돌림. 법칙이 없으면 "왕복이 의미를 보존한다"는 말이 공허하다. |
| 직렬화기 플랫폼 간 일치 | Vitest + jsdom + node | 같은 픽스처를 두 XML 어댑터와 `canonicalizeXHTML()` 에 돌려 바이트 일치. `canonicalizeXHTML()` 은 `(입력 XHTML, 기대 정규 XHTML)` 정답 쌍으로 따로 테스트(속성 순서, NFC 정규화, 자기 닫힘 형태, 엔티티 이스케이프). DOM 동치에서 `parse(canon(serialize(parse(x)))) ≡ parse(x)` 법칙. 정답 쌍이 없으면 두 어댑터가 똑같이 틀려도 통과한다. |
| 보안 회귀 | Vitest | ZIP 폭탄, 경로 탈출, XXE OPF, billion laughs OPF, 악성 SVG, DRM EPUB 이 각각 기대한 하드 실패나 정화 출력을 냄. |
| 저장소 어댑터(`project-store`, `asset-store`) | Vitest + 임시 Neon 브랜치 + 로컬 Blob 에뮬레이터 | RLS 를 매트릭스로 검증. RLS 테이블 전부 × `{SELECT, INSERT, UPDATE, DELETE}` × 행위자 `{owner, stranger, unset-current-user-id}`. `unset` 은 0행이 아니라 `RAISE EXCEPTION` 이어야 함. 재사용된 pgbouncer 연결이 이전 요청의 `app.current_user_id` 를 물려받지 않는다는 회귀 테스트 포함. |
| 서버 함수(`import.*`, `export.*`, `chapter.save`) | Vitest + supertest 식 호출 | 부분 실패 복구(PG 롤백 + 스위퍼가 고아를 남기지 않음)를 포함한 전체 파이프라인. **테스트 이음새**: 모든 단계 전환은 원자적 `UPDATE imports/exports SET status=…` 이면서 NOTIFY 를 낸다. 테스트는 NOTIFY 를 `await` 한다(`waitFor` 재시도 루프 없음). 테스트 전용 `import._advanceToStage(id, target)` 는 `if (process.env.NODE_ENV !== 'test') throw` 로 막고, CI 가 프로덕션 번들에서 `_advanceToStage` 심볼을 찾으면 실패. 두 탭 경합(두 번째 저장 409), 내보내기 밀어내기 경합(`supplanted_by` 사슬, 밀려난 쪽에 고아 `assets` 행 없음), 다섯 한도 각각의 바로 아래·바로 위, 백업 복원 시 감사 로그 행과 메일 발송, 느린 가져오기 + 동시 스위퍼 회귀. |
| 종단 간 | Playwright(chromium + webkit) | (1) 빈 프로젝트 → 타이핑 → 내보내기가 Calibre 에서 열림. (2) 가져오기 → 편집 → 다시 내보내기 왕복. (3) 편집 중 탭 닫기(`context.close({force:true})`) → 다시 열기 → 복구 제안. Playwright 는 제안 배선만 보고 판단 로직은 `shouldOfferRestore` Vitest 단위 테스트가 본다(§9.2 결정표). |
| 시각 회귀(미리보기 iframe) | Playwright + Chromatic/Percy | 픽스처 챕터마다 미리보기 렌더 스냅샷. HTML diff 로 못 잡는 직렬화기·스타일 표류를 잡음. |
| 접근성 | 편집기와 미리보기 iframe 안의 axe-core | **편집기 화면**: CI 의 WCAG 2.1 AA 게이트(AA 위반이면 빌드 실패). `axe-allowlist.json` 항목은 PR 에 근거 필요. **미리보기 iframe**: AA 문서 규칙만(제목 순서, 이미지 alt 유무, 루비 `<rt>`/`<rb>` 의미, 언어 속성). 미리보기는 작가 내용을 렌더하므로 편집기 크롬은 범위 밖. |
| 유효성(외부) | epubcheck CLI(고정 버전) | `epubcheck.jar` 를 고정 major.minor 로 레포에 커밋(현재 목표 5.x). 모든 내보내기 테스트가 오류 0 을 단언. 기대 경고는 `KNOWN_WARNINGS.md` 에 `{rule_id, fixture, reason}` 으로 둠. 추가하려면 PR 근거 필요, epubcheck 업그레이드는 의도된 변경으로 결정 기록. 호출당 60 s 시간 제한. |
| 성능 예산 | Vitest 성능 하니스 + 전용 셀프호스트 러너 | `docs/REQUIREMENTS.md` §8 의 세 p95 목표. N ≥ 30회, 가운데 80% 절사 평균 보고, 기준선은 `main` 의 7일 이동 중앙값. 게이트는 **두 조건**. `p95 > 절대 예산` **그리고** `중앙값 > 기준선의 1.2배`. 한 조건만 넘으면 CI 를 실패시키지 않음(잡음 깜빡임 방지). 걸리면 PR 에 `perf-regression` 라벨을 달고 소유자 확인이 붙을 때까지 머지 차단. |
| 소프트 삭제 수명주기 | Vitest + 임시 Neon 브랜치 | (a) 소프트 삭제된 프로젝트는 기본 라이브러리 목록에서 숨음. (b) `SET LOCAL app.include_deleted = 'true'` 로 휴지통에서 보임. (c) 복원하면 활성으로 돌아오고 자식 테이블까지 `deleted_at` 이 지워짐. (d) 영구 삭제 스위퍼가 `deleted_at + 30d` 에 모든 행과 Blob 을 지움(목록 대조 검사). (e) PITR 보존 5일 설정으로 최악 35일을 플랫폼에서 집행. |
| 리더 앱 스모크 | 릴리스 때 수동 | 샘플 내보내기가 Apple Books, Calibre, Google Play Books 에서 깨끗이 열림. 릴리스 체크리스트로 추적. |

### 12.2 픽스처 EPUB

두 디렉터리를 둔다. `fixtures/synthetic/` 은 빌드 파이프라인이 만들며 빠르고 결정적이다(왕복과 보안 테스트용). `fixtures/real/` 은 Project Gutenberg, Wikisource KR 등에서 고른 퍼블릭 도메인 EPUB 이다(실세계 특이점 테스트용). 테스트는 두 세트 모두에 대해 단언한다.

**합성 — 정상 경로**

- `minimal-3.epub` — 가장 작은 유효 EPUB 3
- `multi-chapter-korean.epub` — 20+ 챕터, 한국어 산문
- `long-series.epub` — **1 000+ 챕터**, 평문. OPF 스파인 크기, `nav.xhtml` 렌더 시간, 위치 정수 계산
- `with-images.epub` — 본문 이미지와 표지
- `with-ruby.epub` — 한자 + 한글 루비
- `heavy-footnotes.epub` — 각주 100+ 개 챕터(각주 마크와 `footnote_block` 부하)
- `legacy-2.epub` — NCX 와 OPF2 메타데이터의 EPUB 2
- `obfuscated-fonts.epub` — IDPF 폰트 난독화

**합성 — 실세계 특이점**

- `crlf-mixed.epub` — CR/LF/CRLF 가 섞인 XHTML
- `nfc-vs-nfd-hangul.epub` — NFC 와 NFD 한글 혼합(macOS 에서 내보낸 EPUB 은 NFD 가 잦다)
- `mojibake-declared.epub` — `<?xml encoding="euc-kr"?>` 로 선언했지만 실제는 UTF-8 바이트
- `vertical-writing.epub` — 비목표. 파서가 "vertical writing not supported" 경고와 함께 깔끔히 거절하는지 단언

**실물(퍼블릭 도메인)**

- `real/gutenberg-kr-short.epub`, `real/gutenberg-en-short.epub` — 작은 Project Gutenberg EPUB(직접 고름)
- `real/wikisource-kr-classical.epub` — 한자가 든 Wikisource 한국 고전
- 실세계 비호환을 만날 때마다 두세 개 더한다.
- **라이선스 목록 집행.** `fixtures/real/LICENSES.yaml` 이 모든 `.epub` 의 `{ filename, source_url, license_spdx, attribution }` 을 담는다. CI(`scripts/check-fixture-licenses.ts`)가 목록에 없는 `.epub` 이나 없는 파일을 가리키는 항목이 있으면 빌드를 실패시킨다.

**합성 생성기 재현성.** `fixtures/synthetic/` 의 모든 픽스처는 `scripts/build-fixtures.ts` 가 고정 시드(`FIXTURE_SEED=0xEPUB`)와 생성기 버전 상수(`FIXTURE_GENERATOR_VERSION = 1`)로 만든다. 같은 시드와 버전이면 바이트까지 같다(CI 가 단언). 버전을 올리려면 달라진 이유를 커밋에 적고 픽스처 기반 스냅샷을 모두 다시 본다.

**시각 회귀 예산.** Chromatic/Percy 스냅샷은 `{정상 경로 픽스처} × {모바일, 데스크톱} × {첫, 가운데, 마지막 챕터}` 로 묶는다. 약 3 × 2 × 3 = 빌드당 18장. 스냅샷 diff 는 PR 에서 CODEOWNERS 승인이 필요하고, `docs/runbooks/visual-regression.md` 런북이 분류와 기준선 재생성 절차를 다룬다.

**보안 회귀(합성)**

- `edge/zip-bomb.epub`(42.zip 식 증폭), `edge/path-traversal.epub`, `edge/xxe-opf.epub`, `edge/billion-laughs.epub`, `edge/malicious-svg.epub`, `edge/drm.epub`, `edge/oversize-compressed.epub`(80 MB 바로 위), `edge/oversize-uncompressed.epub`(200 MB 바로 위), `edge/too-many-entries.epub`(10 000 항목 초과), `edge/polyglot-image.epub`(유효한 HTML 이기도 한 PNG), `edge/svg-with-script.epub`

---

## 13. 관측

- **구조화 로그.** 모든 서버 함수가 request id, project id, user id, 소요 시간, 결과를 남긴다. Vercel 로그 드레인으로 앞으로 고를 관측 스택에 보낸다. 사용자 입력 필드(`title`, 챕터 `title`, 파일 이름)는 로그 전에 CR/LF 를 지운다. 챕터 `doc` 내용은 로그·breadcrumb 에 들어가지 않는다.
- **카운터와 타이머.**
  - 파이프라인: `import.duration`, `export.duration`, `epubcheck.duration`, `epubcheck.cache_hit_ratio`, `pending_sweeper.deletions`
  - 편집기: `chapter.save.409_rate`(작가별), `autosave.queue_depth`, `idb_recovery_prompt.shown`
  - 스키마: 프로젝트별 `chapters.doc_schema_version` 분포(이전 적체 감지)
  - 저장소: `blob.bytes_per_project`(한도에 걸리기 전 증가 감지), `assets.kind` 히스토그램
  - 품질: `import.warnings_by_code` 히스토그램(직렬화기 낮춤 지점 찾기), `epubcheck.errors_by_code` 히스토그램(픽스처 추가 근거)
  - 동시성: `export.superseded_rate`, `imports.awaiting_upload_age_p95`
- **오늘의 epubcheck 실행 수**는 프로젝트별·작가별로 `validation_runs` 에 남는다(상한 집행용).
- **오류 추적**은 모든 소프트 실패 경로에 붙는다(예: `legacy-2.epub` 식 가져오기 경고가 퍼지는지). 오류에는 로그 대조용 `request_id` 를 넣고 챕터 내용은 넣지 않는다.

---

## 14. 알려진 부채

MVP 가 안고 가는 부채다. 어느 것도 MVP 를 막지 않지만 출시 전에 담당자와 함께 부채 목록에 올라 있어야 한다. "해결됨" 표시는 원 스펙 §11.C 가 정책을 정했다는 뜻이다(수치는 `docs/REQUIREMENTS.md`).

| ID | 부채 | 지금 막지 않는 이유 | 언제 문제가 되나, 할 일 |
|---|---|---|---|
| D1 | Postgres + Blob 백업·PITR. RPO/RTO 문서 없음. | Neon 에 PITR, Blob 에 이중화가 있어 플랫폼 기본값으로 MVP 는 충분. | 첫 데이터 손실 사고. 매일 밤 PG 논리 덤프를 Blob 에, Blob 목록 매니페스트, 복원 런북. 키 모델과 2인 승인은 해결됨. |
| D2 | 다중 리전. Fluid Compute 는 다중 리전이지만 Neon 과 Blob 은 저장소별 단일 리전. | 한국 작가 중심 MVP 에는 단일 리전 지연으로 충분. | 리더 앱 수준의 전 세계 지연이 중요해지거나 협업 하위 프로젝트가 읽기 복제본을 원할 때. `vercel.ts` 와 Neon 설정에 기본 리전 고정. |
| D3 | Marketplace 종속 탈출구. | `project-store` 가 유일한 Postgres 호출자, `asset-store` 가 유일한 Blob 호출자라 이음새가 있다(ADR-0003). | 다른 Postgres 나 S3 호환 저장소로 옮길 때 두 모듈만 바뀐다. 추가 조치 없음. |
| D4 | 삭제 연쇄의 완전한 정의. | 프로젝트 삭제가 연쇄를 일으키지만 순서(Blob 과 검증 행을 동기로 지울지 스위퍼로 지울지)는 구현에 맡겨져 있다. | 첫 "프로젝트를 지웠는데 .epub 이 Blob 에 남아 있다" 신고. 출시 전 삭제 런북 작성. PG 행은 동기 삭제, Blob 은 스위퍼가 줍는 소프트 삭제. |
| D5 | 스키마 버전 다운그레이드. | 버전은 앞으로만 가고 미래 문서는 시끄럽게 거절한다(ADR-0015). | 스키마 상승을 넘는 롤백 때. 배포 체크리스트가 역방향 이전 보조 코드를 요구. |
| D6 | 브라우저 매트릭스. | Playwright 는 chromium + webkit. Firefox/Edge 는 안 봄. | Safari/iPad Pro 작가의 버그. 첫 비 Chromium 이슈가 나오면 CI 에 Firefox 채널 추가(해결됨, 정책 확정). |
| D7 | 성능 예산. | 정량 목표가 없었다. | 성능이 조용히 회귀할 때. 해결됨. 세 p95 목표(`docs/REQUIREMENTS.md` §8)와 두 조건 게이트(이 문서 §12.1). |
| D8 | 접근성 범위. | axe-core 는 붙였지만 통과 기준이 없었다. | 고객이 접근성 감사를 요구할 때. 해결됨. 편집기 WCAG 2.1 AA 게이트. |
| D9 | Apple Books / Calibre / Google Play Books 에서 "깨끗이 열림" 수용 스크립트. | 목표에 있지만 통과·실패 스크립트가 없었다. | 해결됨(정책). 스크립트와 `RELEASE_CHECKLIST.md` 는 아직 작성 전. |
| D10 | 삭제 요청 권리 준수. | 자동 저장, 원본 `.epub`, 내보내기, PG PITR 백업을 보관한다. "내 계정 삭제" 흐름은 설계되지 않았다. | 첫 개인정보 요청. 30일 소프트 삭제 + PITR 5일 정책은 해결됨(ADR-0014). 흐름 설계는 Auth 하위 프로젝트가 들어올 때. |
| D11 | 공급망 감시. | lockfile 고정과 Renovate 는 있다. | 우리에게 영향을 주는 첫 epubcheck CVE. 업그레이드 주기는 해결됨(분기 검토). JVM CVE 대응 런북은 아직 없음. |
| D12 | `epubcheck-runner` 역압·실패 예산. | 격리 함수가 검증 도중 죽을 때의 시간 제한·재시도 계약이 없다. `exports` 행이 `'validating'` 에 영원히 머물 수 있다. | 첫 프로덕션 멈춤. 최대 실행 시간(예: 90 s)과 재시도 1회를 정하고, 재시도 뒤에는 `validation.status = 'failed'` 와 구조화된 오류를 남겨 작가가 다시 시작하게 한다. |
| D13 | `chapters.position` 순서 바꾸기 트랜잭션 모양. | `unique(project_id, position)` 과 간격 위치는 순서 바꾸는 쪽이 하나라고 가정한다. 두 탭이 함께 바꾸거나 `chapter-ops.reorder` 가 `chapter.save` 와 경합하면 일괄 처리 도중 유일 위반이 날 수 있다. | 첫 다중 탭 순서 바꾸기 버그. `chapter-ops.reorder` 가 프로젝트 단위 advisory lock 을 잡는다. OCC 토큰과 따로 문서화. |
| D14 | 대규모 스키마 이전 순서. | v1→v5 상승 뒤 1000 챕터 프로젝트는 첫 읽기에 모두 이전하거나(게으름) 배포 때 백그라운드로 이전해야 한다(미리). 내보내기 p95 목표는 미리 이전을 암시하지만 명시하지 않았다. | 상승 뒤 첫 성능 회귀. v2 설계 때 둘 중 하나를 고른다. |
| D15 | `chapter_autosaves` 의 Postgres 바이트 증가. | 단계별 보존은 개수를 묶지 바이트를 묶지 않는다. 50 KB × 보존 약 25개 × 1000 챕터 × 1000 작가 = 약 1.25 TB 도 가능. 작가당 5 GB Blob 한도는 Postgres `jsonb` 를 덮지 않는다. | 첫 Neon 저장 비용 급증. 작가별 PG 바이트 한도나 더 빡빡한 자동 저장 크기 상한을 그때 더한다. |
| D16 | 소프트 삭제된 원본 `.epub` 의 보관 의미. | "프로젝트가 활성인 동안 보관"이라 했지만 30일 소프트 삭제 기간에 원본을 유지하는지는 말하지 않았다. 지금은 원본 에셋의 `deleted_at` 이 설정되어 RLS 가 숨기고 영구 삭제 뒤 스위퍼가 치운다. 나머지 프로젝트와 같은 수명주기다. | 개인정보 감사. 삭제 런북(D4)에 명시. |
| D17 | 스위퍼 자격 증명. | 스위퍼는 `service_admin` 으로 돌지만 Blob 자격 증명은 정하지 않았다. 업로드 토큰을 발급하는 것과 다른, 삭제 전용 서비스 범위 Blob 토큰이어야 한다. | 운영 사고. 스위퍼 모듈을 구현할 때 토큰을 나눈다. |

---

## 15. 원 결정 로그 대응표

원 스펙 §12 의 결정 44개가 어디로 갔는지 적는다. 되돌리기 어렵고 이유가 필요한 것은 ADR 로, 나머지는 이 문서나 `docs/REQUIREMENTS.md` 에 남겼다.

| # | 결정 | 위치 |
|---|---|---|
| 1 | 서버 측 EPUB 파이프라인 | ADR-0001 |
| 2 | ProseMirror JSON 원본 | ADR-0002 |
| 3 | 하이브리드 편집기 배치 | REQUIREMENTS §5.1 |
| 4 | EPUB 2 자동 승격, 레거시 모드 없음 | ADR-0005 |
| 5 | 가져오기·내보내기 항상 비동기 | ADR-0006 |
| 6 | 내용 sha256 에서 나온 멱등 키 | ADR-0007, ADR-0011 |
| 7 | 스테이징 업로드 + 스위퍼 | ADR-0007 |
| 8 | 원본 `.epub` 보관 | REQUIREMENTS §5.3, 이 문서 §7.5 |
| 9 | 검증 캐시 + 프로젝트별 하루 상한 | ADR-0012 |
| 10 | 애플리케이션 검사 위 RLS | ADR-0008 |
| 11 | MVP 에 루비 마크 | REQUIREMENTS §5.2 |
| 12 | 단계별 자동 저장 보존 | REQUIREMENTS §5.5, 이 문서 §9.4 |
| 13 | 낙관적 동시성 + IndexedDB, CRDT 아님 | ADR-0010 |
| 14 | DRM 거절, 폰트 난독화 지원 | ADR-0016 |
| 15 | 인증 공급자를 고르지 않음 | ADR-0009, §3 |
| 16 | `validation_runs` 카운터 테이블 | ADR-0012 |
| 17 | `updated_at` 이 아닌 단조 `version` | ADR-0010 |
| 18 | 두 단계 Blob 업로드 + 서버 재해시 | ADR-0007 |
| 19 | 매 저장 서버 측 문서 검사 | §9.3 |
| 20 | 비정규화 `owner_id` | ADR-0008 |
| 21 | `current_user_id()` 예외, 세션 모드 풀러 | ADR-0008 |
| 22 | 직렬화기·빌드 모듈 분리 | ADR-0004 |
| 23 | `chapter-ops` 도메인 층 | ADR-0004 |
| 24 | `validation_results` 서버 내부 전용 | ADR-0012 |
| 25 | `project_version` 멱등 + 밀어내기 | ADR-0011 |
| 26 | epubcheck 격리 함수 | ADR-0012 |
| 27 | 미리보기 = 별도 Vercel 프로젝트, 별도 eTLD+1 | ADR-0013 |
| 28 | 계정 단위 한도 | REQUIREMENTS §7, ADR-0012 |
| 29 | 공유 `canonicalizeXHTML()`, 정규형 일치 | ADR-0004, §12.1 |
| 30 | 스위퍼 불변식 | ADR-0007, §5.3 |
| 31 | `validateShape` / `validateReferences` 분리 | ADR-0004, §9.3 |
| 32 | 소프트 삭제 스키마 | ADR-0014 |
| 33 | `WITH CHECK` + 특권 역할만 `owner_id` 변경 | ADR-0008 |
| 34 | Postgres 역할 셋 | ADR-0008 |
| 35 | 밀려난 내보내기는 6단계 전에 멈춤, 클라이언트 자동 이동 | ADR-0011 |
| 36 | SVG 정화는 새 경로에 기록 | ADR-0007, §8.1 |
| 37 | `imports/_staging/`(`projects/_pending/` 에서 개명) | ADR-0007 |
| 38 | `audit_log` 테이블 | §5.1, REQUIREMENTS §6 |
| 39 | 두 조건 성능 게이트 | §12.1 |
| 40 | `shouldOfferRestore()` 결정표 고정 | §9.2, ADR-0010 |
| 41 | `normalize()` 세 법칙 | §12.1 |
| 42 | `canonicalizeXHTML()` 정답 쌍 테스트 | §12.1 |
| 43 | `imports` 부분 유일 제약 + 중복 클릭 정리 | ADR-0007, §7.4 |
| 44 | 미리보기 CSP 좁힘, 에셋 출처의 폰트 CORS/CORP | ADR-0013, §8.2 |

### 15.1 원문의 모순과 정리

원 스펙 안에서 서로 어긋난 곳은 뒤에 내린 결정을 따랐다.

- §7 보안 표는 폰트에 `Content-Disposition: attachment` 를 붙인다고 했지만 §5.7 과 결정 #44 는 붙이지 않는다. 뒤의 것을 따른다(§8.2).
- §7 보안 표는 `chapter-codec.validate(doc)` 가 `image.src` 의 같은 프로젝트 소속까지 본다고 했지만 결정 #31 이 이를 `validateShape` 와 `validateReferences` 로 나눴다. 나눈 쪽을 따른다(§9.3).
- §5.2 5단계는 Blob 이 `_pending` 경로에 남는다고 했지만 결정 #37 이 `imports/_staging/` 로 개명했다. 개명을 따른다.
- §8.2 내보내기 4단계의 모듈은 원문에서 `epub-build` 였지만 §2.3 이 ZIP 배치 불변식을 `epub-zip` 에 두므로 `epub-zip` 으로 적었다(`epub-build` 가 조율한다).
- §3.1 의 `validation_runs` 는 프로젝트 키 테이블인데 §10 은 작가별 실행 수도 여기에 남긴다고 했다. 작가별 하루 상한을 어디서 셀지는 Phase 3 에서 정한다(프로젝트별 행을 합산하거나 작가 키 테이블을 더한다).
- §11.C 계정 삭제 행의 "소프트 삭제 중 복원은 같은 2인 절차"는 계정 삭제 뒤 운영자가 되살리는 경우로 읽었다. 작가는 휴지통에서 직접 되살린다(ADR-0014).
- §5.7 은 표지에도 본문 이미지와 같은 허용 목록(GIF, SVG 포함)을 적용했지만 2026-12-21 오너 결정으로 표지는 PNG, JPEG, WebP 만 받는다(§8.1).
- §11.C 성능 예산은 "20% 넘게 회귀하면 CI 실패" 라 했지만 §9.1 과 결정 #39 는 두 조건 게이트다. 두 조건 게이트를 따른다.
