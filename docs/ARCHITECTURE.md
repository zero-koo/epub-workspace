# EPUB Editor Core — 아키텍처 설계

> 원본: `docs/superpowers/specs/2026-06-05-epub-editor-core-design.md`(2026-06-05, 삭제됨. `git show ebdf459:docs/superpowers/specs/2026-06-05-epub-editor-core-design.md` 로 볼 수 있다)을 옮겨 정리했다.
> 용어는 `CONTEXT.md`, 되돌리기 어려운 결정의 이유는 `docs/adr/`, 제품 요구와 정책 수치는 `docs/REQUIREMENTS.md` 에 있다.

---

## 1. 시스템 개요

```text
┌──────────────── 브라우저 (TanStack Start, 클라이언트 렌더링) ────────────────┐
│  편집기(TipTap/ProseMirror) · 챕터 사이드바 · 메타데이터 폼                  │
│  미리보기 iframe ← chapter-codec + browser-xml-adapter (서버 왕복 없음)     │
└──────┬───────────────────────────────────────────────────┬─────────────────┘
       │ 구독 · mutation · action                           │ 서명 주소로 올리기 · 읽기
┌──────▼───────────────────────────────┐            ┌──────▼─────────────────┐
│  Convex                              │ 서명 · 확인 │  Vercel Blob           │
│  데이터 · 소유자 확인 · 저장 · 로그인 ├───────────►│  비공개, 싱가포르       │
│  작업 상태 · 예약 정리 · Blob 자격증명│ · 지우기    │  파일의 바이트          │
└──────┬───────────────────────▲───────┘            └──────▲─────────────────┘
       │ 작업 시작(작업 토큰)    │ 결과 기록 · 주소 요청       │ 서명 주소로 읽기 · 쓰기
┌──────▼───────────────────────┴───────────────────────────┴─────────────────┐
│  Vercel 작업자 함수 (Node.js 24 LTS, 싱가포르)                               │
│  가져오기 파싱 · 내보내기 빌드 · SVG 정화     epubcheck 는 Sandbox 에서 격리  │
└────────────────────────────────────────────────────────────────────────────┘
```

- **브라우저**는 편집기, 챕터 사이드바, 메타데이터 폼, 샌드박스 iframe 미리보기를 맡는다. 미리보기는 로컬에서 도는 JSON→XHTML 직렬화기로 렌더한다. 타이핑 지연에 서버 왕복이 없다.
- **Convex**는 데이터, 권한, 저장, 작업 상태, 예약 작업을 맡는다(ADR-0018~0023). 파일의 목록과 상태도 가지며 Blob 자격 증명을 가진 유일한 곳이다.
- **Vercel Blob**은 파일의 바이트만 가진다. 누가 읽고 쓸지는 Convex 가 파일마다 서명한 주소로 정한다(ADR-0020).
- **Vercel 함수**는 EPUB 파싱, 빌드, SVG 정화만 맡고, epubcheck 검증은 Vercel Sandbox 에 시킨다(ADR-0025). 결과는 Convex 에 적는다(ADR-0021).

### 1.1 경계를 이렇게 둔 이유

- 편집기는 `.epub` 형식을 모르고 ProseMirror JSON 만 안다(ADR-0002). WYSIWYG 층은 단순하게 남고 EPUB 도구 사슬은 따로 진화한다.
- 미리보기와 내보내기가 직렬화기 하나를 함께 쓴다(ADR-0004). 작가가 미리보기에서 본 것이 내보낸 `.epub` 에 그대로 들어간다.
- 신뢰할 수 없는 EPUB 을 여는 코드는 데이터에 닿는 자격 증명을 갖지 않는다. 작업 하나의 토큰과 그 작업의 파일 주소만 갖는다(ADR-0020, ADR-0021).

---

## 2. 스택과 저장소

| 영역 | 선택 |
|---|---|
| 프론트엔드 | TanStack Start on Vercel. SPA 모드의 정적 파일(ADR-0027) |
| 화면 부품과 스타일 | Base UI, Tailwind CSS 4, 우리 색 토큰(ADR-0027, `docs/SCREENS.md` §2) |
| 백엔드·데이터베이스 | Convex |
| 파일 | 비공개 Vercel Blob, 싱가포르(ADR-0020) |
| 로그인 | Convex Auth v2, Google(ADR-0022) |
| 무거운 작업 | Vercel 함수(Node.js 24 LTS, Fluid Compute, `sin1`)(ADR-0021) |
| 예약 작업 | Convex cron 과 scheduler(ADR-0023) |
| 편집기 | TipTap (ProseMirror) |
| 스키마 | Convex `schema.ts` 하나(ADR-0018) |
| 테스트 | Vitest, `convex-test`, `fast-check`, Playwright(시각 회귀 포함), axe-core, epubcheck CLI |

설계에 영향을 준 플랫폼 한도와 출처는 ADR-0018(문서·트랜잭션), ADR-0020(파일), ADR-0021(실행 시간·메모리)에 있다. 2026-12-26 기준이며 구현할 때 다시 확인한다.

---

## 3. 로그인

Convex Auth v2 가 세션을 가진다(ADR-0022). 신원은 소유자 module 한 곳에서만 읽는다(ADR-0019).

- 첫 로그인 때 Convex Auth 가 부르는 내부 mutation 이 `users` 행을 만든다. 공개 함수로 `users` 를 만들지 않는다.
- 편집기는 로그인 상태를 클라이언트에서 확인하고, 로그인 전에는 작가의 데이터를 구독하지 않는다.
- 로그인한 사용자를 묻는 함수만 로그아웃일 때 `null` 을 돌려준다. 나머지 공개 함수는 모두 예외를 던진다.
- 접근 토큰에는 세션 id 만 있다. 소유자 module 이 `getAuthUserId` 로 세션에서 `users` 의 id 를 얻는다. 세션이 없어지면 토큰이 남아 있어도 로그아웃이다.
- Google 콜백은 컴포넌트가 `/oauth/google/callback` 에서 직접 받는다. 경로는 `convex.config.ts` 의 `httpPrefix` 가 정하고 앱의 `http.ts` 는 없다.
- 로그인한 뒤 돌아갈 수 있는 곳은 `SITE_URL` 하나다. 값이 없으면 로그인을 시작할 수 없다.
- 백엔드 테스트는 `convex-test` 안에서 실제로 세션을 만들어 로그인한다. Google 의 응답만 흉내 낸다.
- 브라우저 테스트는 로컬 백엔드의 관리자 키로 인증 컴포넌트의 내부 함수를 불러 세션을 만들고, 받은 토큰을 `localStorage` 에 넣어 연다. 배포되는 함수에는 테스트용 로그인이 없다.

가입 정책, 계정 설정, 계정 삭제는 Auth 하위 프로젝트에 남는다.

---

## 4. 서버 모듈

EPUB 모듈은 프레임워크와 무관한 평범한 TypeScript 이고 따로 단위 테스트할 수 있다. Convex 함수와 Vercel 함수는 이 모듈들을 부르는 얇은 조율자다.

| 모듈 | 도는 곳 | 책임 |
|---|---|---|
| `epub-parse` | Vercel | `.epub` 바이트 → `Book` 과 가져오기 경고(순수). `packages/epub` 의 `parseEpub`. 파싱 파이프라인을 조율하고 `epub-zip`, `opf-reader`, `nav-reader`, `chapter-codec` 에 맡긴다. 책을 거절할 때는 `ZipError`, `XmlError`, `OpfError`, `EpubError` 가운데 하나를 던진다. 규칙은 §7.2 에 있다. |
| `opf-reader` | Vercel | OPF XML → `{ title, language, metadata, manifest, spine, coverPath, toc }` 와 식별자(순수). OPF2 의 표기를 OPF3 의 뜻으로 읽는다. `href` 를 아카이브 안 경로로 풀어 주고, 원격 리소스와 아카이브 밖의 경로를 구별되는 `OpfError` 로 거절한다. 매니페스트에 없는 스파인 항목은 빼고 그 수를 준다. 저자 칸이 하나라 첫 저자만 두고 나머지 `dc:creator` 는 역할과 함께 기여자로 옮긴다. |
| `nav-reader` | Vercel | NCX 또는 `nav.xhtml` → 순서 있는 목차. 없거나 깨졌거나 쓸 항목이 없으면 스파인과 챕터 제목으로 만든다. 스파인에 없는 곳을 가리키는 항목은 경고하고, 하위 항목이 있으면 묶는 제목으로 남긴다. |
| `epub-build` | Vercel | `Book` → `.epub` 바이트 스트림(순수). 빌드 파이프라인을 조율하고 `chapter-codec`, `opf-writer`, `nav-writer`, `epub-zip` 에 맡긴다. 규칙은 §10.2 에 있다. |
| `opf-writer` | Vercel | 같은 값에 식별자, 고친 시각, 목차 문서의 경로를 더한 것 → OPF3 XML(순수). 시각은 밖에서 받아 같은 입력이면 결과가 같다. 목차 랜드마크가 목차 문서를 가리키므로 그 문서를 스파인 끝에 `linear="no"` 로 넣는다(RSC-011). 다시 읽으면 `opf-reader` 의 `spine` 에도 나오니, `epub-parse` 가 `toc.path` 와 같은 것을 챕터에서 뺀다. 제목이나 언어가 비었으면 깨진 OPF 를 쓰지 않고 `OpfError` 를 던진다. |
| `nav-writer` | Vercel | 목차 → `nav.xhtml`(랜드마크 포함). 챕터에 없는 `id` 를 가리키는 조각은 부르는 쪽이 뗀다(RSC-012). `epub-build` 는 챕터 단위로만 가리켜 조각을 쓰지 않는다. |
| `epub-zip` | Vercel | 쓰기는 순서 있는 파일 목록 → `.epub` 바이트 스트림. 파일의 내용도 스트림으로 받아 하나씩 흘린다. `mimetype` 이 첫 항목, STORED, extra field 없음, 나머지는 DEFLATE. 같은 입력이면 바이트까지 같다. 읽기는 `.epub` 바이트 → 경로와 내용의 사전. 상한(§11)을 넘거나 경로가 위험하면 구별되는 `ZipError` 를 던진다. ZIP 배치 불변식을 소유한다. |
| `svg-sanitize` | Vercel | SVG 바이트 → 정화한 SVG 바이트(순수). `packages/svg-sanitize` 의 `sanitizeSvg`. 가져오기와 편집기 업로드가 함께 쓴다. 정화할 수 없으면 원본을 돌려주지 않고 `SvgError` 를 던진다. 규칙과 상한은 §11 에 있다. |
| `epub-validate` | 격리 러너 | 고정 버전 epubcheck jar 를 `.epub` 에 돌려 구조화된 이슈를 돌려준다. 자격 증명도 외부 네트워크도 없는 Vercel Sandbox 에서 돈다(ADR-0012, ADR-0025). |
| `chapter-codec` | 브라우저, Vercel, Convex | ProseMirror JSON ↔ EPUB XHTML(`writeChapter`, `readChapter`). 브라우저 미리보기와 서버 내보내기가 함께 쓴다. 순수하며 `{ parseXML, serializeXML }` 어댑터를 주입받는다. 변환 규칙은 §7.2 에 있다. `packages/chapter` 에 있고, 이 패키지가 문서 타입(§5.4), 왕복 테스트용 정규화기 `normalize(doc)`, 순수 모양 검사 `validateShape(value)`(§9.3)도 내보낸다. Convex 는 모양 검사만 쓴다. |
| `chapter-migrations` | 브라우저, Vercel, Convex | `docSchemaVersion` v1 → v2 → … 앞으로 가는 이전 사슬(ADR-0015). `packages/chapter` 에 있다. |
| `xml-adapter` | 브라우저, Vercel | `packages/xml`. 두 구현 `node-xml-adapter`(`@rgrove/parse-xml`)와 `browser-xml-adapter`(`DOMParser`). 둘 다 `{ parseXML, serializeXML, canonicalizeXHTML }` 를 내보낸다. 다른 것은 파서뿐이다. DOCTYPE 과 이름 엔티티 처리, 이름공간 풀이, 쓰기는 같은 코드를 쓴다(ADR-0026). |
| `owner` | Convex | 소유자 module. `ownerQuery`, `ownerMutation`, `ownerAction`, `getOwned`, `getOwnedTrashedProject`, 그리고 `ownerAction` 이 부르는 단계를 선언하는 `internalOwnerQuery`, `internalOwnerMutation`(ADR-0019). 신원을 읽는 유일한 곳. |
| `blob-store` | Convex(Node 런타임) | `@vercel/blob` 을 부르는 유일한 곳(ADR-0020). `"use node"` 파일은 다른 런타임에서 import 할 수 없으므로 모두 내부 action 이다. `signPuts`, `signGets`, `heads`, `sniff`, `del` 은 여러 개를 한 번에 받고, `list` 는 한 쪽씩 준다. `sniff` 는 앞 1 MB 를 읽어 형식과 화소 수만 돌려준다. 그 값을 받아들일지는 부르는 쪽이 정한다. 비즈니스 로직이 없고, 테스트는 메모리에서 도는 가짜로 바꿔 끼운다. |
| `files` | Convex | `files` 행의 상태 전이와 작가별 사용량. 다른 모듈은 `files` 를 직접 고치지 않는다. `reserveFiles`, `registerFiles`, `deleteFiles` 는 부르는 쪽의 mutation 안에서 도는 도우미다(§5.3). `claimDeletions`, `settleDeletions` 는 파일 지우기 작업만 쓴다. |
| `assets` | Convex | 편집기의 이미지, 표지, 폰트(§8). 종류별 형식과 크기를 확인해 올리기 주소를 주고, 올라온 파일을 확인해 에셋으로 만들고, 책의 본문 이미지를 나열하고(`list`), 읽기 주소를 준다. 형식과 화소 수는 순수 함수 `lib/sniffImage` 가 앞 1 MB 로 알아낸다. |
| `clips` | Convex | 작가의 상용구(§5.8). 목록, 만들기, 고치기, 지우기. 개수와 크기의 상한을 집행한다. |
| `log` | Convex | 로그를 남기는 유일한 곳. 정해진 이름, 숫자, id, 코드만 받는다(§13). |
| `editor-events` | Convex | 화면이 알리는 카운터(`record`). 정해진 이벤트와 숫자, 참거짓만 받아 로그 한 줄로 남기고 데이터베이스에 쓰지 않는다(§13.1). |
| `public-errors` | Convex | 공개 함수가 던지는 코드의 목록과 타입 `PublicErrorCode`. 파일은 `lib/publicErrors.ts` 다. 화면은 이 타입으로 문구의 표를 만든다(`docs/SCREENS.md` §16). `convex/` 에서 던지는 코드가 여기에도, 작업자만 듣는 코드의 목록(`tests/audit-exceptions.ts`)에도 없으면 감사 테스트가 실패한다. 던지지 않고 답으로 주는 이유는 들어 있지 않다. `assets.register` 의 것은 `Registration` 타입에 있다. |
| `job-access` | Convex | 작업 토큰 확인. `jobQuery`, `jobMutation`, `jobAction`, 작업의 프로젝트에 있는 문서만 주는 `getInJob`, 그리고 `jobAction` 이 부르는 단계를 선언하는 `internalJobMutation`(ADR-0021). 작업 토큰을 확인하는 유일한 곳. |
| `jobs` | Convex | 작업의 시작(`startJob`), 작업자 호출, 잡기(`claim`), 마감, 실패(`failJob`). 가져오기와 내보내기가 함께 쓴다(ADR-0021). |
| `exports` | Convex | 작가가 부르는 내보내기 함수. 시작(`begin`), 진행 구독(`get`), 목록(`list`), 다운로드 주소(`getDownloadUrl`). |
| `export-job` | Convex | 작업자가 부르는 내보내기 함수(§10.2). 파일은 `exportJob.ts` 다. 최근 5개만 남기는 일도 여기서 한다. |
| `export-snapshot` | Convex | 시작한 시점의 책을 `exportParts` 에 적고 읽는 유일한 곳. 파일은 `lib/exportSnapshot.ts` 다. |
| `chapter-ops` | Convex | 간격을 둔 위치로 순서 바꾸기, 초안 표시, 버전 기록 목록과 미리보기, 현재로 복원과 새 챕터로 복원, 나누기와 합치기, `assets` 를 조회하는 `validateReferences(doc, projectId)`. 순서 바꾸기, 나누기와 합치기, 버전 기록, 복원은 `chapterOps.ts` 에, 만들기, 저장, 초안 표시, 지우기는 `chapters.ts` 에 있다. |
| `book-text` | Convex | 책 전체의 현재 본문을 나눠 읽기(`read`)와 찾아 바꾼 본문의 저장(`replace`). 규칙은 §9.7 에 있다. |
| `toc` | Convex | 책의 목차(§5.1). 영구 삭제 말고 `tocs` 를 다루는 유일한 곳이고 파일은 `lib/toc.ts` 다. 가져오기는 `saveToc`, 내보내기는 `getToc` 와 `toFlatToc` 를 부른다. 항목을 고치는 셈은 순수 모듈 `lib/tocEntries.ts` 에 있다. |
| `parts` | Convex | 챕터를 묶는 부. 목록(`list`), 만들기, 이름 바꾸기, 옮기기, 없애기, 챕터를 부 안팎으로 옮기기(`moveChapter`). 챕터의 순서와 목차를 함께 고치는 일은 `lib/parts.ts` 가 한다. |
| `outline` | Convex, 편집기 | 챕터 목록의 짜임(순수, `lib/outline.ts`). 챕터의 순서에 부를 입히고(`arrange`) 챕터나 부를 옮긴 짜임을 셈한다. 서버와, 답을 기다리지 않고 보이는 편집기가 같은 파일을 쓴다. |
| `worker` | Vercel | `apps/worker`. Convex 가 부르는 주소(§7.1). 비밀, 경로, 메서드, 본문을 차례로 확인하고 202 로 답한 뒤 `import` 나 `export` 처리기를 돌린다. 처리기가 던진 예외는 여기서 끝난다. 편집기에서 올린 SVG 도 정화한다(§8.1). |
| `worker/job` | Vercel | `apps/worker/src/job.ts`. 가져오기와 내보내기의 공통 부분. `runJob` 이 작업을 잡고, 끝났다는 답을 들으면 멈추고, 280초에 신호로 멈춘 뒤 실패를 적는다(§7.1). 작업자에서 Convex 를 부르는 유일한 곳이다. 함수의 이름과 모양은 `packages/backend` 의 타입만 가져와 맞춘다. |
| `worker/import` | Vercel | `apps/worker/src/import.ts`, `importedAssets.ts`, `importedChapters.ts`. 원본을 읽고, 에셋을 올리고, 챕터를 쓰고, 드러낸다(§7.2). |
| `worker/export` | Vercel | `apps/worker/src/export.ts` 와 `exportedBook.ts`. 책을 읽고, 임시 파일로 만들고, 올리고, 검증하고, 끝낸다(§10.2). |
| `audit` | Convex | 감사 로그(`auditLog`)에 쓰는 유일한 곳(epub-workspace#9). |
| `crons` | Convex | 정리 작업(§5.7). |

`epub-parse` 가 내놓고 `epub-build` 가 받는 책의 타입은 `packages/epub` 의 `Book` 이다. `metadata` 는 `projects.metadata` 와 같은 모양이다. 이미지와 폰트는 바이트 대신 바이트를 여는 함수로도 줄 수 있어 책 전체를 메모리에 올리지 않는다.

워크스페이스는 pnpm 모노레포다. Convex 함수는 `packages/backend`, EPUB 모듈은 `packages/epub`, `packages/chapter`, `packages/xml`, `packages/svg-sanitize`, `packages/epub-validate`, 편집기는 `apps/editor`, 작업자 함수는 `apps/worker` 에 둔다. 작업자는 배포 키도 Blob 연결도 없는 별도 Vercel 프로젝트이고, 개발과 운영이 나뉜다(ADR-0021). 도메인 타입은 Convex 가 `schema.ts` 에서 만든 `Doc<…>` 과 `Id<…>` 를 쓴다. 따로 관리하는 타입 패키지는 두지 않는다.

Postgres 설계의 뼈대였던 `packages/shared-types`, `packages/project-store`, `packages/asset-store` 는 지웠다. 무엇을 버리고 바꿨는지는 §16 에 있다.

---

## 5. 데이터 모델

### 5.1 Convex 스키마

모든 문서에는 Convex 가 붙이는 `_id` 와 `_creationTime` 이 있다. `?` 는 선택 필드다. 시각은 밀리초 숫자다. `ownerId` 는 프로젝트와 작가 단위 행에만 있다. 나머지는 `projectId` 로 소유자를 찾는다.

```text
users                                          -- Convex Auth 의 createUser 가 만든다
                                               --   이메일 같은 인증 정보는 복사하지 않는다(ADR-0022)

projects                                       -- 책 한 권
  ownerId         → users
  title, language                              -- 예: 'ko'
  metadata        { author?, publisher?, isbn?, description?, subjects[], contributors[] }
  style?          { body: { lineHeight, paragraphGap, indent, align }, title: { align, size, spaceAbove }, sceneBreak }
                                               -- 책 스타일. 없으면 「기본」이다(ADR-0030)
  coverAssetId?   → assets
  coverColor?                                  -- 지금 표지에서 고른 색의 이름. 브라우저가 계산한다(ADR-0028)
  sourceAssetId?  → assets                     -- 가져온 원본 EPUB
  lifecycle       { state: 'importing' }
                  | { state: 'active' }
                  | { state: 'trashed', deletedAt }
                  | { state: 'purging' }       -- 영구 삭제 중. 되돌릴 수 없다
  인덱스: 소유자+상태, 상태+삭제 시각

projectRevisions                               -- 프로젝트마다 한 줄. 저장마다 바뀌는 값만 떼어 둔다
  projectId, projectVersion, updatedAt         -- 챕터·목차·메타데이터·책 스타일·폰트를 고칠 때마다 +1. 내보내기 멱등용(ADR-0011)
  인덱스: 프로젝트

chapters                                       -- 프로젝트 안의 순서 있는 목록. 본문은 없다
  projectId
  position        number                       -- 간격을 둔 값(1024, 2048…). 옮기면 소수나 음수도 된다
  title, isDraft
  인덱스: 프로젝트+위치

tocs                                           -- 가져왔거나 부를 만든 책의 목차. 프로젝트마다 많아야 한 줄
  projectId                                    -- 없으면 내보낼 때 챕터 제목으로 만든다
  entries[]       { depth, chapterId → chapters, title?, partId? }   -- title 이 없으면 챕터 제목
                  | { depth, title, partId? }               -- 묶는 제목
                                               --   partId 가 있는 맨 위 항목이 부다
                                               --   읽는 순서대로. depth 는 0 부터 99, 바로 앞보다 한 단계까지만 깊다
  인덱스: 프로젝트

chapterVersions                                -- 저장 한 번에 한 줄. 현재 본문과 버전 기록이 모두 여기 있다
  projectId, chapterId
  version         number                       -- 챕터 안에서 1, 2, 3… 낙관적 동시성 토큰(ADR-0010)
  bodyId          → chapterBodies
  docSchemaVersion, wordCount, savedAt
  source          'autosave' | 'manual' | 'import' | 'pre-import-overwrite' | 'pre-replace'
                                               --   autosave 만 정리 대상이다. import 는 가져오기가 만든 첫 버전
  memo?                                        -- 수동 저장의 메모
  supersededAt?                                -- 없으면 현재 본문. 다음 저장이 찍는다
  인덱스: 챕터+버전, 프로젝트+supersededAt, 출처+supersededAt, 챕터+출처+supersededAt

chapterBodies                                  -- 불변. 고치지 않고 새로 만든다
  projectId
  doc             string                       -- ProseMirror JSON 문자열, UTF-8 1 000 000바이트 이하
  인덱스: 프로젝트

files                                          -- Blob 파일 하나에 한 줄. 올리기 주소보다 먼저 생긴다(ADR-0020)
  ownerId
  projectId?      → projects                   -- 가져오기의 원본은 프로젝트가 생긴 뒤에 채운다
  kind            'cover' | 'image' | 'font' | 'source-epub' | 'export-epub'   -- 예약할 때 정하고 바꾸지 않는다
  pathname        string                       -- 'files/{fileId}.{ext}'
  contentType
  byteSize                                     -- reserved 에서는 신고한 크기, stored 부터는 확인한 크기
  sha256?                                      -- 서버가 계산한 값. 원본 EPUB 과 내보낸 EPUB 만
  uploadExpiresAt                              -- 마지막으로 내준 올리기 주소의 만료
  state           { kind: 'reserved' }
                  | { kind: 'stored', etag }
                  | { kind: 'deleting', nextAttemptAt, attempts }
  인덱스: state.kind+uploadExpiresAt, state.kind+state.nextAttemptAt, 프로젝트

assets
  projectId
  kind                                         -- files.kind 와 같다
  fileId          → files                      -- stored 인 파일만. 확인을 마친 뒤에만 행이 생긴다
  uploadFileId    → files                      -- 브라우저가 등록할 때 넘긴 id. SVG 만 fileId 와 다르다(§8.1)
  contentType
  orphanedAt?                                  -- cover·image 만. 보이는 곳이 없는 동안. 등록할 때 찍힌다
  인덱스: 프로젝트+종류, uploadFileId, orphanedAt

assetRefs                                      -- 이미지를 보이는 곳마다 한 줄(ADR-0020)
  projectId, assetId
  holderId        → chapters | chapterVersions | projects
                                               --   챕터는 현재 본문, 버전은 autosave 가 아닌 모든 버전, 프로젝트는 표지
  인덱스: holderId, assetId, 프로젝트

imports
  ownerId
  requestKey      string                       -- 브라우저가 파일을 한 번 고를 때마다 만든 값(§7.4)
  projectId?      → projects                   -- 작업자가 첫 내용을 쓸 때 생긴다. 실패하면 비운다
  fileId?         → files                      -- 올린 원본 EPUB. 지운 뒤에는 없다
  sha256?                                      -- 작업자가 첫 단계에서 계산해 적는다
  progress        { status: 'awaiting-upload' }
                  | { status: 'pending' | 'parsing' | 'persisting', tokenHash?, deadlineAt }
                  | { status: 'done', finishedAt }
                  | { status: 'failed', finishedAt, error }
                  | { status: 'duplicate', finishedAt, duplicateOf → imports }
  warnings[], omittedWarnings                  -- 가져오기 경고와 저장하지 않은 수
  인덱스: 소유자+상태, 소유자+requestKey, 소유자+sha256, fileId, 프로젝트,
          상태+deadlineAt, 상태+finishedAt

exports
  projectId
  options         { includeDrafts, validate }
  baseProjectVersion
  progress        { status: 'pending' | 'packaging', tokenHash?, deadlineAt }
                  | { status: 'validating', tokenHash?, deadlineAt, sha256, skipped? }
                                               -- skipped: 'skipped-by-user' | 'skipped-rate-limited'
                  | { status: 'done', finishedAt, assetId?, validation }  -- 오래된 결과물을 지우면 assetId 가 없어진다
                  | { status: 'failed', finishedAt, error }
                  | { status: 'superseded', supplantedBy → exports }
                                               -- validation: { status: 'pass' | 'fail' | 'failed-to-run'
                                               --   | 'skipped-by-user' | 'skipped-rate-limited',
                                               --   issues[], omittedIssues }
  인덱스: 프로젝트+상태, 상태+deadlineAt, progress.assetId

exportParts                                    -- 시작한 시점의 책을 나눠 담은 조각. 만든 지 1시간 뒤 지운다
  projectId, exportId
  part            { kind: 'book', modifiedAt, title, language, metadata, coverAssetId?, fonts[] }
                                               --   fonts: { assetId, fileId, contentType }
                  | { kind: 'toc', entries[] } --   저장한 목차가 있는 책에만. tocs.entries 와 같은 모양
                  | { kind: 'chapters', first, chapters[] }  -- 500개씩. { chapterId, versionId, title, isDraft }
  인덱스: exportId+part.kind+part.first, 프로젝트

chapterPurges                                  -- 지운 챕터의 남은 버전과 본문을 지울 일감(§5.7)
  projectId, chapterId, dueAt
  인덱스: dueAt, 프로젝트

validationResults                              -- 파일 해시로 찾는 검증 캐시. 내부 함수만 읽는다(ADR-0012)
  sha256, issues[], omittedIssues, ranAt
  인덱스: sha256, ranAt

usageDays                                      -- 작가별 하루 한도 카운터
  ownerId, date, exports, validations          -- date 는 'YYYY-MM-DD', UTC
  인덱스: 소유자+날짜

validationRuns                                 -- 프로젝트별 하루 검증 카운터
  projectId, date, count
  인덱스: 프로젝트+날짜

ownerUsage                                     -- 작가마다 한 줄. files 행이 생기고 없어질 때 함께 고친다
  ownerId, fileBytes
  인덱스: 소유자

clips                                          -- 작가의 상용구. 책에 딸리지 않는다(§5.8)
  ownerId, name
  doc, docSchemaVersion                        -- 챕터 본문과 같은 문서. 이미지는 없다
  인덱스: 소유자

auditLog                                       -- 추가만 하는 운영 감사 로그
  actor           'user' | 'operator' | 'system'
  actorId?, targetUserId?, targetResource, targetId?
  action          'soft-delete' | 'restore' | 'hard-delete' | 'restore-from-backup' | …
  notes                                        -- 원고 내용은 넣지 않는다
  인덱스: 대상 작가
```

- **배열과 크기.** Convex 배열은 8 192개, 문서는 1 MiB 까지다. 내보내기를 시작한 시점의 책은 한 문서에 들어가지 않을 수 있어 `exportParts` 에 나눠 담는다. 챕터 제목이 모두 상한(300자)이면 1 000개만으로 1 MiB 를 넘는다. 조각을 모두 더해 4 MB 까지 받고 넘으면 `export-too-large` 로 거절한다(§10.3). `issues` 와 `warnings` 는 500개까지만 저장하고 넘친 수를 `omittedIssues` 와 `omittedWarnings` 에 적는다. `issues` 는 심각한 것부터 남긴다. 순서대로 자르면 경고 뒤의 오류가 빠져 캐시에서 통과로 읽힌다. 문구는 500자, 경로는 150자에서 잘라 500개가 모두 길어도 1 MiB 를 넘지 않는다.
- **목록의 크기.** 제목과 메타데이터에는 글자 상한이 있다(`docs/REQUIREMENTS.md` §7.2). 모든 글자가 4바이트일 때 프로젝트는 70 489바이트, 챕터는 1 342바이트다. 프로젝트와 휴지통 목록의 200개는 약 14.1 MB, 챕터 목록의 8 192개는 약 11.0 MB 라 한 트랜잭션의 읽기 한도와 함수의 반환 한도(16 MiB, 약 16.8 MB) 안에 든다. 2026-12-26 로컬 Convex 백엔드에서 프로젝트를 이보다 큰 77 469바이트로, 챕터를 1 342바이트로 채워 세 목록이 돌아오는 것을 확인했다. 가져오기도 `lib/bookFields.ts` 로 같은 상한을 지킨다. 넘는 필드는 거절하지 않고 줄이며 경고한다. 소개 하나가 길다고 책 전체를 막을 까닭이 없고, 원래 글은 보관한 원본 EPUB 에 있다. 언어 태그는 중간에서 자르면 다른 태그가 되므로 첫 부분만 남긴다.
- **배열에 든 것의 모양.** `contributors` 는 `{ name, role }`, `issues` 는 `{ severity, code, message, path?, line?, column? }`, `warnings` 는 `{ code, message, chapterId?, location? }` 다. 에셋을 건너뛴 경고처럼 챕터가 없는 것도 있다.
- **유일해야 하는 것**(챕터 위치, `fileId`, 하루 카운터, 진행 중인 가져오기의 해시)은 mutation 이 인덱스로 확인한다. mutation 은 직렬화 가능한 트랜잭션이라 두 요청이 경합하면 한쪽이 다시 돈다.
- **챕터 순서.** 옮기면 앞뒤 챕터의 위치 가운데 값을 적어 그 챕터의 행만 고친다. 맨 앞과 맨 끝은 1024 를 빼거나 더한다. 같은 자리에 50번쯤 끼워 소수로도 자리가 없으면, 같은 mutation 이 그 자리 앞뒤로 500개씩을 고르게 다시 편다. 책 전체의 번호를 다시 매기지 않는 이유는 Convex 가 고치는 문서마다 조회를 하나로 세기 때문이다. 2026-12-27 로컬 Convex 백엔드에서 8 192개를 모두 고치는 mutation 은 조회 한도(4 096번)에 걸렸다. 부를 옮기면 그 부와 건너뛴 챕터 가운데 적은 쪽을 모두 고친다. 적은 쪽이 4 000개쯤이면 같은 한도에 걸려 옮기지 못한다(계산값). 그런 부는 실제 책에서 볼 수 없어 나누지 않는다. 제목이 모두 상한인 8 192개 책에서 간격이 다 찬 자리로 옮기는 것은 1 001개를 고치고 약 0.2초에 끝났다.
- **목차의 모양.** 중첩 목차는 100단계까지 겹쳐 Convex 의 중첩 한도(16)를 넘으므로 읽는 순서대로 늘어놓고 깊이를 적는다. 작업자와도 이 모양(`FlatTocEntry`)으로 주고받고, 작업자가 `packages/epub` 의 `flattenToc` 와 `nestToc` 로 `Book.toc` 와 바꾼다. 가져온 목차는 8 192줄, 512 KiB 까지 받고 넘으면 `toc-too-large` 로 거절한다. 나머지 절반은 나중에 만드는 챕터의 자리다. 다른 챕터를 묶는 300자 제목의 챕터를 수백 개 지우면 남는 제목이 문서 한도를 넘어 지우기가 실패할 수 있다. 실제 책에서는 볼 수 없는 크기라 막지 않는다. 제목이 챕터 제목과 같으면 적지 않아 한 줄이 약 60바이트다(계산값).
- **부.** 부는 따로 표를 두지 않고 목차의 맨 위 묶음(`depth` 0)이다(ADR-0029). 책을 읽는 순서는 `chapters.position` 만, 묶음과 제목은 `tocs.entries` 만 정한다.
  - **`partId`** 는 부의 항목에만 있는 선택 필드다. 부를 만들면 새 UUID 를 적는다. 가져오고 한 번도 고치지 않은 목차에는 없어 목록이 `toc-<자리>` 로 만들어 주고, 처음 고칠 때 그 값을 저장한다. 그래서 이미 있는 책을 옮겨 적지 않는다.
  - **부가 없고 가져오지도 않은 책**에는 `tocs` 행이 없다. 첫 부를 만들 때 챕터마다 한 줄을 적는다.
  - **목록의 모양(`arrange`).** 순서는 언제나 읽는 순서다. 목차에 없는 챕터는 바로 앞 챕터를 따른다. 옮기거나 지우거나 합친 탓에 그런 챕터의 앞이 바뀌어 다른 부에 보이게 되면, 같은 mutation 이 그 챕터를 제자리에 적는다(`listStrays`). 가져온 목차에서 한 부의 챕터가 흩어져 있으면 가장 긴 구간만 부로 보이고 나머지는 부 밖에 보인다. 그런 책에서는 챕터를 부에 넣어도 부 밖에 보이거나, 「여기부터 새 부」가 목차의 순서로 나뉠 수 있다. 한 챕터를 여러 번 가리키면 처음 자리의 것이다.
  - **챕터를 가리키는 묶음**은 그 챕터가 첫 챕터인 부다. 그 챕터를 옮기거나 그 앞에 다른 챕터를 두면 갈 곳 없이 묶기만 하는 제목으로 바뀐다.
  - **없애기**는 하위 항목을 한 단계씩 올린다. 그 아래에 묶음이 있었으면 그것이 부가 된다.
  - **상한**은 목차 8 192줄과 1 MB 다. 부를 만들거나 옮기다 넘으면 `toc-full` 이고 아무것도 바꾸지 않는다.
  - **옛 편집기 탭.** `chapters.list` 는 그대로라 부를 모르는 탭은 챕터만 본다. 그 탭이 부르는 `chapterOps.move` 는 앞 챕터의 부에 넣는다. 다만 그 자리가 원래 부 밖이고 바로 다음 챕터가 원래 부에 있으면 그 부의 맨 앞에 둔다. `chapters.create` 에 `partId` 를 주지 않으면 마지막 챕터의 부에 들어간다.
- **챕터를 고친 뒤의 목차.** 저장한 목차가 있는 책에서만 한다. 챕터를 고치는 mutation 이 함께 고친다.
  - **만들기**: 받은 부의 끝에, `null` 이면 책의 맨 끝, 부 밖에 넣는다. 그 사이 부가 없어졌어도 책의 맨 끝이다. **새 챕터로 복원**은 원래 챕터의 부의 끝이다. 목차가 8 192줄이면 넣지 않고 챕터만 만든다.
  - **옮기기**: 그 챕터의 항목을 새 자리로 옮긴다. 한 파일을 절마다 가리킨 하위 항목은 함께 간다. 목차에 없던 챕터는 적지 않아도 그 자리에 보이면 적지 않는다.
  - **나누기**: 목차에는 챕터까지만 있고 챕터 안의 자리는 없다(가져올 때 조각을 버린다). 그래서 항목의 제목을 본문의 제목 블록과 차례로 견준다. 뒤쪽에 있는 제목의 항목은 새 챕터를 가리킨다. 차례로 찾지 못하면 본문에 하나뿐인 같은 제목을 찾고, 그것도 없으면 앞 항목을 따라간다. 첫 항목은 언제나 원래 챕터의 것이다. 새 챕터의 제목과 같은 항목이 없으면 만들기처럼 원래 챕터의 항목 뒤에 넣는다.
  - **합치기**: 합친 챕터의 항목은 앞 챕터를 가리킨다. 다만 챕터 제목만 적힌 항목은 뺀다. 그러지 않으면 나눴다 합칠 때마다 항목이 는다. 그 제목이 본문의 제목 블록에 있거나, 다른 항목을 묶거나, 앞 챕터가 목차에 없으면 남긴다. 챕터 이름을 바꾸면 그 이름을 쓰던 항목도 따라 바뀌므로, 나눈 뒤 이름을 바꿔 합친 절의 항목은 챕터 제목으로 보고 뺀다.
  - **이름 바꾸기**: 챕터 제목과 같던 항목만 따라간다. 제목을 다르게 적은 항목은 그대로다.
  - **지우기**: 항목을 뺀다. 다른 챕터를 묶던 항목은 묶는 제목으로 남는다. 마지막 챕터를 지워도 부는 빈 채로 남는다. 남은 항목이 없으면 목차를 지운다.
  - **초안**: 목차는 그대로 두고 내보낼 때 뺀다. `toFlatToc` 가 책에 드는 챕터만 세어 번호를 매기고, 하위 항목이 남지 않은 묶는 제목을 뺀다. 다른 챕터를 묶는 초안은 묶는 제목으로 남는다.
- **`projectVersion`** 은 챕터, 목차, 메타데이터, 책 스타일을 고치거나 폰트를 등록하고 지우는 모든 mutation 이 도우미 하나를 거쳐 올린다. 폰트는 결과물에 파일로 들어가므로 올리지 않으면 폰트를 바꾼 뒤의 내보내기가 앞의 것과 같은 요청이 된다. 이미지는 본문이나 표지에 넣어 저장할 때 오른다. 표지의 색만 적는 `projects.colorCover` 는 내보낸 책을 바꾸지 않으므로 올리지 않는다. 트리거는 없다. `projects` 가 아니라 `projectRevisions` 에 두는 이유는 `getOwned` 가 프로젝트 행을 읽기 때문이다. 같은 행에 있으면 저장할 때마다 그 프로젝트의 모든 구독이 다시 돈다.

### 5.2 소유자 확인

공개 함수는 모두 소유자 래퍼를 지나간다(ADR-0019).

| 부르는 쪽 | 선언 | 확인 |
|---|---|---|
| 로그인한 작가 | `ownerQuery`, `ownerMutation`, `ownerAction` | `ctx.owner` 해석, 문서마다 `getOwned`. action 은 이 확인을 하는 내부 query·mutation 만 부른다 |
| Vercel 작업자 | `jobQuery`, `jobMutation`, `jobAction` | 작업 id, 토큰 해시, 작업 상태, 프로젝트 상태(`active` 나 `importing`). 그 작업의 프로젝트만. 마감은 mutation 과 action 이 본다. query 는 시각을 읽지 않는다 |
| 예약 작업 | 내부 함수 | 호출자가 없다. 밖에서 부를 수 없다 |
| 로그인 전 | 인증 함수, 현재 사용자 조회 | 이름을 감사 테스트에 적어 둔다 |

- **작업 함수의 답**은 `{ ended: false, value }` 이거나 `{ ended: true }` 다. 뒤의 것이 「끝남」이다. 작업이 없거나, 끝났거나, 밀려났거나, 프로젝트가 `active` 나 `importing` 이 아니면 아무것도 쓰지 않고 「끝남」으로 답한다. 끝난 행에는 해시가 없으므로 토큰을 보지 않는다. 도는 작업에 틀린 토큰은 `invalid-job-token`, 지난 마감은 `job-deadline-exceeded` 예외다. 다른 프로젝트의 문서는 없는 문서와 같은 `not-found` 다.
- **작업 함수의 거부 테스트.** 작업 함수를 새로 만들면 `tests/job-access.test.ts` 의 매트릭스에 줄을 더한다. 같은 작가의 다른 책 id 를 넣어 `not-found` 를 확인하므로 `getInJob` 을 빠뜨린 함수가 걸린다.
- **인자는 래퍼가 검사한다.** Convex 의 검사는 어긋난 인자를 통째로 로그와 오류에 적어 원고, 책 제목, 토큰 원문이 남는다(2026-12-27 로컬 백엔드에서 확인). 그래서 소유자 래퍼와 작업 래퍼는 `lib/unloggedArgs.ts` 로 Convex 에 `v.any()` 를 선언하고 `args` 로 직접 검사한다. 어긋나면 작가용 함수는 `invalid-arguments`, 작업 함수는 `invalid-job-arguments` 로 거절한다. 받는 값은 Convex 의 검사와 같다. 다만 action 에는 `db` 가 없어 id 가 글자인지만 보고, 다른 테이블의 id 는 action 이 부르는 단계에서 걸린다. 원고가 실리는 내부 함수도 같은 도우미로 선언한다.
- `getOwned` 는 소유자가 다르거나, 없거나, 프로젝트가 `active` 가 아니면 같은 오류를 낸다. 휴지통 함수만 `trashed` 프로젝트를 가져오는 별도 도우미를 쓴다.
- `imports` 는 예외다. 프로젝트가 아직 없거나 `importing` 인 동안에도 진행과 실패 이유를 보여야 하므로 `imports.ownerId` 로만 확인한다. 그 행으로 `importing` 프로젝트의 내용을 읽을 수는 없다.
- `clips` 도 `ownerId` 로만 확인한다. 작가의 것이라 프로젝트가 없다.
- 파일 주소를 만드는 함수도 `getOwned` 를 거친다. 경로나 파일 id 를 안다고 읽을 수 없다. 이미 내준 주소는 만료될 때까지 누구에게나 듣는다. 확인은 Blob 이 서명으로 한다.
- 소유권 이전은 MVP 에 없다.

**앞으로의 호환(Publisher Collaboration).** 프로젝트 공유가 들어오면 `getOwned` 가 접근 권한을 묻는 함수로 바뀐다. 호출자가 단일 소유자 모양에 기대지 않게 한다.

### 5.3 파일

바이트는 비공개 Vercel Blob 에, 목록과 상태는 `files` 에 있다(ADR-0020). 경로는 `files/{fileId}.{ext}` 하나뿐이다. 어느 프로젝트의 무슨 파일인지는 경로가 아니라 행이 말한다. 확장자는 우리가 정한다. Blob 이 확장자로 형식을 정하기 때문이다.

```text
          올리기 주소 발급        확인 후 등록
  (없음) ─────────────► reserved ───────────► stored
                           │                    │
     만료 1시간 뒤 정리,     │                    │ 에셋 삭제 · 영구 삭제 ·
     등록 거절              ▼                    ▼ 중복 · 실패한 가져오기
                        deleting ◄──────────────┘
                           │ Blob 에서 지우기 성공
                           ▼
                        (행 없음)
```

| 일 | 부르는 쪽 | 하는 쪽 |
|---|---|---|
| 올리기 주소 | 브라우저, 작업자 | `ownerAction` 또는 `jobAction`. mutation 이 한도를 확인하고 `reserved` 행을 만든 뒤 서명한다 |
| 올리기, 읽기 | 브라우저, 작업자 | Blob 과 바로. 서명이 경로, 동작, 만료, 크기, 형식을 묶는다 |
| 등록 | 브라우저, 작업자 | action 이 `head()` 로 크기와 ETag 를 확인한다. 앞 1 MB 를 읽어 형식도 본다. 작업자가 올린 에셋도 같다. 신뢰할 수 없는 책을 여는 쪽이 말한 형식을 믿지 않는다 |
| 읽기 주소 | 브라우저 | `assets.getUrls` 하나가 여러 에셋의 소유를 확인하고 15분 주소를 준다. 화면은 받은 지 10분이 지나면 새로 받는다 |
| 지우기 | mutation, 예약 작업 | 행을 `deleting` 으로 바꾸고 Node action 이 지운다(§5.7) |

- **경합.** 상태 전이는 모두 `files` 행 하나를 읽고 고치는 mutation 이다. 등록과 정리가 겹치면 하나만 `reserved` 를 본다. 정리가 이기면 등록은 "올린 시간이 지났습니다. 다시 올려 주세요" 로 끝난다.
- **도우미의 약속.** 셋 다 여러 파일을 한 번에 받는다. 한 mutation 에서 하나씩 `Promise.all` 로 부르면 사용량을 서로 덮어쓴다.
  - `reserveFiles(ctx, { ownerId, projectId?, uploadExpiresAt }, uploads)` 는 파일마다 `{ fileId, put }` 을 준다. `put` 은 `signPuts` 에 그대로 넘긴다. 한도를 넘으면 `file-quota-exceeded` 다. 종류별 형식과 크기 상한은 부르는 쪽이 먼저 확인한다.
  - `registerFiles(ctx, [{ fileId, head }])` 의 `head` 는 action 이 `heads` 에서 받은 값이다. 브라우저나 작업자가 말한 값을 넘기지 않는다. `reserved` 가 아니면 `file-not-reserved`, 신고보다 크면 `file-too-large`, 같은 파일이 두 번 있으면 `file-repeated` 다. 예외가 mutation 을 되돌리므로 실패한 파일은 다른 mutation 에서 `deleteFiles` 로 지운다.
  - `deleteFiles(ctx, fileIds, { notBefore? })` 는 이미 지우고 있거나 없는 파일을 지나간다. 파일을 가리키던 에셋은 부르는 쪽이 같은 mutation 에서 지운다.
- **지우는 시각.** `nextAttemptAt` 은 `uploadExpiresAt` 1시간 뒤, 지금, 부르는 쪽이 준 시각 가운데 가장 늦은 때다. 만료 전에 지우면 같은 주소로 다시 올라올 수 있다.
- **사용량.** `reserved` 부터 행이 없어질 때까지 신고했거나 확인한 크기를 `ownerUsage` 에 센다. 올리기만 하고 등록하지 않는 식으로 한도를 넘을 수 없다.
- **작업자가 올린 파일.** 크기는 `jobAction` 이 Blob 에 물어 적는다. 작업자가 말한 값을 쓰지 않으므로 뚫린 작업자도 한도를 속이지 못한다. 다른 프로젝트의 경로에는 쓸 수 없다.
- **`deleting` 으로 가는 길은 하나다.** `files` 모듈의 도우미만 이 전이를 한다. 그 파일을 기다리던 `awaiting-upload` 가져오기가 있으면 같은 mutation 이 `failed` 로 바꾼다. 어느 상태든 가져오기의 `fileId` 는 비운다.
- **도중에 멈춘 경우.**

| 멈춘 곳 | 남는 것 | 정리 |
|---|---|---|
| 예약한 뒤, 올리기 전 | `reserved` 행 | 만료 1시간 뒤 `deleting`. 없는 파일을 지워도 성공한다 |
| 올린 뒤, 등록 전 | `reserved` 행과 파일 | 같다 |
| 등록 action 도중 | `reserved` 행과 파일 | 같다. 브라우저가 다시 부르면 이어서 끝난다. SVG 는 정화본을 새로 예약하고, 앞의 정화본은 이 표대로 정리될 때까지 사용량에 남는다 |
| `deleting` 으로 바꾼 뒤, Blob 에서 지우기 전 | 행과 파일 | 다음 시도 |
| Blob 에서 지운 뒤, 행을 지우기 전 | 행 | 다음 시도가 다시 지우고 행을 없앤다 |

### 5.4 챕터 스키마(MVP)

문서는 ProseMirror 의 `Node.toJSON()` 이 주는 JSON 이다. 타입은 `packages/chapter` 의 `document.ts` 에 있다. 표에 없는 노드, 마크, 속성은 거절한다. 속성은 기본값이 없고 모두 적는다. `align` 만 적지 않아도 된다.

| 노드 | 속성 | 자식 |
|---|---|---|
| `doc` | | 블록 1개 이상, 그 뒤에 `footnote_block` 0개 이상 |
| `paragraph` | `align`(선택) `left`, `center`, `right`, `justify` | 인라인 0개 이상 |
| `heading` | `level` 1, 2, 3, `align`(선택) | 인라인 0개 이상 |
| `horizontal_rule`(장면 전환) | | 없음 |
| `blockquote` | | 블록 1개 이상 |
| `ordered_list` | `start` 32비트 정수 | `list_item` 1개 이상 |
| `bullet_list` | | `list_item` 1개 이상 |
| `list_item` | | `paragraph` 하나, 그 뒤에 블록 0개 이상 |
| `image` | `src` 비어 있지 않은 문자열(에셋 id), `alt` 문자열 | 인라인 0개 이상(캡션) |
| `footnote_block` | `id` | 블록 1개 이상 |
| `hard_break` | | 없음 |
| `text` | (`text` 키에 글자) | 없음 |

블록은 `paragraph`, `heading`, `horizontal_rule`, `blockquote`, `ordered_list`, `bullet_list`, `image` 다. 인라인은 `text` 와 `hard_break` 이고 마크는 `text` 에만 붙는다.

| 마크 | 속성 | 뜻 |
|---|---|---|
| `bold`, `italic`, `underline`, `strikethrough` | | |
| `superscript`, `subscript` | | 위첨자, 아래첨자 |
| `ruby` | `reading` 비어 있지 않은 문자열 | 덮은 글자 전체의 읽기 |
| `link` | `href`(§9.3 의 스킴만) | |
| `footnote` | `id` | 덮은 글자가 본문에 보이는 참조 표시(`1`, `*`)다. 같은 `id` 의 `footnote_block` 을 가리킨다 |

한 글자에 같은 마크를 두 번 붙일 수 없고, `link` 와 `footnote` 를 함께 붙일 수 없다. 둘 다 `<a>` 가 되는데 `<a>` 안에는 `<a>` 를 넣을 수 없다. `superscript`, `subscript`, `footnote` 도 둘씩 함께 붙일 수 없다. 위이면서 아래인 글자는 없고, 각주 참조는 이미 위첨자로 보인다. 편집기는 이 마크들이 서로를 밀어내게 한다(ProseMirror 의 `excludes`).

**이렇게 정한 이유**

- **정하지 않은 정렬은 적지 않는다.** 읽는 앱에 맡긴다는 뜻이고 `left` 와 다르다. ProseMirror 가 적는 `align: null` 은 저장할 때 받아서 뺀다. 문단마다 적으면 상한에 가까운 옛 챕터가 커져 저장되지 않는다.
- **캡션은 `image` 의 자식이다.** 속성에 문자열로 두면 캡션에 루비, 링크, 각주를 쓸 수 없다. 캡션이 없는 것은 자식이 없는 것이다. 캡션을 가지므로 이미지는 블록이고 문단 안에 들어가지 않는다.
- **루비의 읽기는 마크의 속성이다.** 본문 글자는 문서에 그대로 남아 글자 수와 검색에 잡힌다. 읽기는 세지 않는다. ProseMirror 는 같은 마크가 붙은 이웃 글자를 하나로 잇는다. 그래서 읽기가 같은 루비 둘이 맞붙으면 루비 하나로 읽는다. 그런 원본은 가져올 때 글자와 읽기를 함께 이어(`各各`, `각각`) 읽기를 잃지 않게 한다.
- **각주 마크는 참조 표시 글자에 붙는다.** 각주가 설명하는 낱말에 붙이고 번호를 계산하는 길도 있었다. 그러면 원본의 `*` 나 `[1]` 이 사라지고, 되돌릴 때 어디부터 낱말인지 따로 적어야 한다. 대신 각주를 옮겼을 때 번호를 다시 매기는 일은 편집기가 한다.
- **`footnote_block` 의 `id` 는 `[A-Za-z][A-Za-z0-9_-]{0,63}` 이고 문서 안에서 하나뿐이다.** 그대로 XHTML 의 `id` 로 쓴다. 가져올 때 맞지 않는 id 는 바꿔 적는다. 참조가 없는 블록은 받는다. 작가가 참조 표시만 지운 순간에도 저장돼야 한다. 한 블록을 여러 번 가리켜도 된다.
- **각주에는 문단 말고도 블록이 모두 들어간다.** 인용이나 목록이 든 각주를 가져올 때 낮추지 않는다. 각주 안에 각주 블록은 들어가지 않는다.
- **목록 항목은 문단으로 시작한다.** ProseMirror 의 목록 명령이 이 모양을 전제로 한다. `<li>` 가 다른 것으로 시작하면 가져올 때 빈 문단을 앞에 둔다.
- **줄바꿈에 붙은 마크는 받아서 뺀다.** ProseMirror 는 선택 영역에 마크를 씌울 때 그 안의 줄바꿈에도 붙인다. 거절하면 평범한 편집이 저장되지 않고, 남겨 두면 글자를 지운 뒤 줄바꿈에만 남은 각주 마크가 저장을 막는다.
- **줄바꿈은 루비를 끊는다.** 줄바꿈 양쪽의 루비는 읽기가 같아도 둘이고 읽기가 두 번 나온다. 그래서 편집기는 줄바꿈을 넘는 선택에 루비를 씌우지 않는다. 가져올 때 `<ruby>` 안의 `<br/>` 은 빼고 루비 하나로 읽는다.
- **각주의 짝은 편집기가 맞춘다.** 각주 블록을 지우면 그것을 가리키는 마크도 지우고, 붙여 넣은 각주 블록에는 새 `id` 를 준다. 그러지 않으면 §9.3 이 저장을 거절한다. 참조가 든 글을 복사하면 블록도 클립보드에 싣는다. 싣지 않으면 붙인 참조가 가리킬 것이 없다.
- **편집기는 숫자로만 된 참조 표시를 관리한다.** 참조를 지우면 숫자까지 지우고, 순서가 바뀌면 다시 매긴다. 번호가 이어져 있던 챕터만 다시 매기고 첫 수는 그대로 둔다. 그 밖의 표시(`*`, `[1]`, 낱말)는 원본의 글이므로 마크만 뺀다. 서버에서 온 글과 되돌리기에서는 짝만 맞추고 번호는 매기지 않는다. 그러지 않으면 작가가 고치지 않은 챕터가 고친 것이 된다.
- **나눈 챕터의 각주는 참조를 따라간다.** 양쪽이 가리키는 각주는 양쪽에 둔다. 아무도 가리키지 않는 각주는 원래 챕터에 남는다. 합칠 때 겹치는 `id` 는 새로 짓고, 번호가 겹치면 뒤 챕터의 번호를 앞 챕터의 마지막 번호 뒤로 민다. 나눌 때는 1부터 빠짐없이 이어진 번호만 양쪽에서 1부터 다시 매긴다. 합치는 두 챕터의 번호가 모두 그러면 합친 글에도 1부터 다시 매긴다. 책 전체에 이어 매긴 번호는 원본의 뜻이라 두고, 숫자가 아닌 표시는 고치지 않는다.
- **나누는 자리.** 문단, 제목, 인용, 목록은 둘로 가른다. 번호 목록의 뒤쪽은 이어지는 번호에서 시작한다. 캡션 안이면 이미지 뒤, 루비나 각주 표시의 가운데면 그 뒤에서 나눈다. 둘로 가르면 읽기나 번호가 두 번 나온다. 어느 한쪽에 글도 이미지도 장면 전환도 없으면 나누지 않는다.
- **링크의 주소가 올바른지는 저장할 때 보지 않는다.** 스킴만 본다. 주소를 적는 도중에도 저장돼야 한다. 내보낼 때 URL 로 읽히지 않는 주소는 링크를 빼고 글자를 남긴다.

TipTap 의 기본 확장은 이 표에 없는 속성을 더한다(`orderedList` 의 `type`, `image` 의 `title`, `link` 의 `target` 등). 이름도 다르다(`hardBreak`, `strike`). 편집기는 표와 같은 확장을 따로 정의한다. `packages/chapter/tests/tiptap.test.ts` 에 이 표와 같은 TipTap 스키마가 있고, 생성한 문서가 그 스키마에 들어갔다 나와도 그대로임을 확인한다.

**뜻이 같은 문서.** `normalize` 는 뜻이 같은 두 문서를 같은 JSON 으로 만든다. 다음만 다르면 뜻이 같다. 마크가 같은 이웃 텍스트를 어디서 나눴는지, 마크와 속성의 순서, 빈 `content` 와 `marks` 를 적었는지. 공백과 글자의 유니코드 정규형은 건드리지 않는다.

**MVP 에서 뺀 것**: 표, 코드 블록, 임베디드 비디오·오디오, 원시 HTML, 사용자 CSS 클래스.

### 5.5 스키마 진화

두 가지가 따로 진화한다.

- **챕터 본문.** `docSchemaVersion` 은 본문을 쓴 ProseMirror 스키마 버전이다. `chapter-migrations` 가 `v1 → v2 → …` 사슬을 갖고 읽을 때 앞으로 이전한다. 노드를 더하거나 마크를 빼면 버전이 오르고 기존 문서는 계속 열린다. 버전은 앞으로만 간다. 지금은 v2 다. v2 는 정렬과 첨자를 더했고 v1 문서는 그대로 v2 문서다. 그래도 버전을 올린 것은 옛 코드의 탭이 새 본문을 만났을 때 깨진 챕터가 아니라 새로고침하라는 안내를 보이게 하려는 것이다. 옛 탭이 보낸 본문은 새 서버가 그대로 받는다. 서버가 v1–v4 만 알면 `docSchemaVersion = 5` 문서는 "클라이언트가 오래되었습니다. 새로고침하세요" 오류로 거절한다. 스키마를 올린 배포를 넘는 롤백은 안전하지 않다(ADR-0015).
- **Convex 테이블.** 배포할 때 기존 행이 새 `schema.ts` 와 맞지 않으면 배포가 실패한다. 선택 필드로 넓히고, 내부 mutation 으로 나눠 채우고, 다음 배포에서 좁힌다(ADR-0018).

### 5.6 문서 크기 상한과 미래의 분할

- 챕터 본문 하나는 **직렬화 JSON UTF-8 1 000 000바이트, 텍스트 250 000자(약 5만 단어), 서로 다른 이미지 500장** 이 상한이다. 이미지 수는 `validateReferences` 가, 나머지는 `validateShape` 가 집행한다(§9.3). 넘으면 저장을 거절하고 UI 가 챕터를 나누라고 안내한다.
- 바이트 상한은 Convex 문서 한도(1 MiB)에서 나왔다(ADR-0018). 웹소설 한 화는 20~25 KB 라 약 40배 여유가 있다.
- 25만 자를 한글로 채우면 40자 문단에서 약 1.12 MB, 100자 문단에서 약 0.90 MB 다(계산값). 문단이 짧은 글은 바이트 상한에 먼저 닿는다.
- 1 000 챕터 프로젝트의 현재 본문은 약 25 MB 다. 한 트랜잭션(16 MiB)으로 읽을 수 없으므로 책 전체를 다루는 코드는 언제나 나눠 읽는다.
- **미래의 분할(MVP 밖, 계획 아님).** 1 MB 를 넘어야 하면 본문을 블록 묶음으로 나눠 `chapterBodies` 여러 줄에 둔다.

### 5.7 정리 작업

Convex 예약 작업이 하루에 한 번씩 돈다. 파일, 자동 저장, 멈춘 작업, 지운 챕터, 내보내기 조각은 한 시간에 한 번, 어긋남 점검은 일주일에 한 번이다. 모두 내부 함수이고, 정해진 양만 처리하고 남으면 스스로 다시 예약한다(ADR-0023). 「훑는 법」이 커서인 작업은 지우지 않을 행도 만나므로 커서를 다음 실행에 넘긴다.

| 작업 | 하는 일 | 훑는 법 |
|---|---|---|
| 휴지통 | `deletedAt` 이 30일 지난 프로젝트를 `purging` 으로 바꾼다 | 상태+삭제 시각 |
| 영구 삭제 | `purging` 프로젝트의 파일을 모두 `deleting` 으로 바꾸고 딸린 행을 지운다. 프로젝트 행은 `files` 행이 하나도 없을 때 지운다. `purging` 이 되면 바로 돌고, 하루 한 번 남은 것을 이어서 지운다 | 상태 |
| 고아 이미지 | `orphanedAt` 이 30일 지난 표지·본문 이미지의 에셋을 지우고 파일을 `deleting` 으로 바꾼다. 같은 mutation 에서 참조가 없는지 다시 보고, 있으면 지우지 않고 `orphanedAt` 을 없앤다 | orphanedAt |
| 버려진 업로드 | 올리기 주소가 만료되고 1시간이 지난 `reserved` 파일을 `deleting` 으로 바꾸고, 기다리던 가져오기를 `failed` 로 바꾼다 | state.kind+uploadExpiresAt |
| 파일 지우기 | 시각이 된 `deleting` 파일을 Blob 에서 지우고 행을 없앤다. 실패하면 간격을 1분부터 하루까지 늘려 다시 한다 | state.kind+state.nextAttemptAt |
| 자동 저장 | 단계별 보존(§9.4)을 벗어난 `autosave` 버전과 본문을 지운다 | 출처+supersededAt 을 커서로 |
| 검증 캐시 | 30일 지난 `validationResults` 를 지운다 | ranAt |
| 멈춘 작업 | 마감이 지났는데 끝나지 않은 가져오기와 내보내기를 실패로 처리한다. 보통은 예약한 마감 함수가 먼저 하고, 이 작업은 예약이 사라졌을 때를 맡는다. 프로젝트 없이 끝난 가져오기 행은 30일 뒤 지운다 | 상태+deadlineAt, 상태+finishedAt |
| 지운 챕터 | `dueAt` 이 지난 `chapterPurges` 의 버전, 본문, 참조를 지우고 다 없어지면 그 행을 지운다 | dueAt |
| 내보내기 조각 | 만든 지 1시간이 지난 `exportParts` 를 지운다. 작업 마감(15분)보다 길어 진행 중인 것은 읽을 수 있다. `exports` 행은 남는다 | 만든 시각 |
| 어긋남 점검 | Blob 목록과 `files` 를 견줘 어긋난 수를 기록한다. 종류별 저장량과 가장 큰 프로젝트도 남긴다. 지우지 않는다 | Blob 목록과 `files` 를 커서로 |

파일 지우기는 action 을 부르기 전에 `nextAttemptAt` 을 10분 뒤로 미룬다. action 이 죽어도 10분 뒤에 다시 잡힌다. 겹쳐 돌아도 지우기는 두 번 해도 같다.

**할 일은 예약이 아니라 행에 적는다.** Convex 백업에는 예약된 함수가 들어가지 않는다([Backups](https://docs.convex.dev/database/backup-restore)). 예약에만 적힌 일은 복원하면 사라진다. 예약은 일을 빨리 시작하는 데만 쓰고, 놓친 일은 위의 정리 작업이 행을 보고 찾는다.

작가가 챕터를 지우면 챕터 행과 현재 본문의 이미지 참조는 바로 없어진다. 버전과 본문, 버전이 가진 참조는 `chapterPurges` 에 1시간 뒤로 적고 정리 작업이 지운다. 진행 중인 내보내기가 읽고 있을 수 있기 때문이다.

Blob 에서 지우는 일은 환경 변수 `FILE_DELETION_PAUSED` 로 멈춘다. 값이 무엇이든 있으면 멈추고, 풀려면 변수를 없앤다. 백업을 복원하는 동안 쓴다. 환경 변수는 백업에 덮이지 않는다.

**계정을 지울 때.** 프로젝트에 딸린 행은 위의 영구 삭제가 지우지만 상용구는 작가에게 딸려 남는다. `internal.cleanup.clips.purgeOwner` 가 작가 한 명의 상용구를 20개씩 지우고 남으면 스스로 다시 예약한다. 계정 삭제 흐름은 아직 없다(§14 D10). Auth 하위 프로젝트가 만들 때 새 로그인을 막은 뒤 이것을 부른다.

실패한 가져오기가 만든 프로젝트(`importing`)는 실패 처리에서 바로 `purging` 으로 바꾼다. 가져오기 행은 `projectId` 를 비워 남긴다. 함께 지우면 작가가 실패한 이유를 볼 수 없다.

내보내기가 끝나면 같은 프로젝트의 내보낸 EPUB 가운데 최근 5개만 남기고 나머지 파일을 15분 뒤로 잡아 `deleting` 으로 바꾼다. 받고 있던 다운로드가 끊기지 않게 하려는 것이다. 내보내기 행과 검증 요약은 남는다.

### 5.8 상용구

작가가 저장해 두고 모든 책에서 쓰는 글이다. 화면은 `docs/SCREENS.md` §9.10 에 있다.

- **챕터 문서와 같은 모양이다.** `clips.doc` 은 §5.4 의 문서이고 저장할 때 챕터 본문과 같은 `checkBody` 를 지난다. 읽을 때는 `migrateChapter` 와 `validateShape` 를 지난다. 그래서 스키마가 오르면 상용구도 같은 사슬로 옮겨지고, 옛 탭이 새 버전의 상용구를 만나면 그 하나만 쓸 수 없다고 알린다. 나머지와 원고는 그대로 쓴다.
- **이미지는 담지 않는다.** `src` 는 한 프로젝트의 에셋 id 라 다른 책에서 읽을 수 없다. 화면이 빼고 알리며, 서버도 이미지가 있으면 `clip-has-image` 로 거절한다.
- **각주는 블록까지 담고 넣을 때마다 새 id 를 준다.** 상용구 안의 각주는 문서 하나에서 짝이 맞는다. 넣는 일은 붙여 넣기의 정리(`transformPasted`, `features/formatting/footnotes.ts`)를 지나므로 블록이 챕터 끝으로 가고 번호를 다시 매긴다.
- **크기.** 하나에 32 KiB, 작가마다 100개라 많아도 3.2 MiB 다(계산값). 화면이 목록을 글까지 통째로 구독하므로 한 트랜잭션의 읽기 한도(16 MiB)보다 훨씬 작게 잡았다. 하나를 고치면 목록이 다시 온다. 배포 전체의 쓰기 한도(1초에 4 MiB, §14 D25)에 견주면 저장 하나는 1% 가 안 된다.
- **내보낸 책과 상관없다.** 원고에 넣은 글은 그 챕터의 글이 된다. 상용구를 고치거나 지워도 `projectVersion` 은 오르지 않는다.

---

## 6. 편집기 화면 구조

배치, 상태, 문구는 `docs/SCREENS.md` 에, 요구사항은 `docs/REQUIREMENTS.md` §5.1 에 있다. 구조상 중요한 것만 적는다.

- 편집기는 정적 파일이다. 서버에서 그리지 않고 서버 함수도 없다. 데이터는 브라우저가 Convex 에서 바로 구독한다(ADR-0027). 빌드는 `apps/editor/dist/client` 에 나오고, 파일이 아닌 주소는 `/_shell.html` 로 보낸다.
- 메타데이터와 내보내기는 모달이나 드로어로 열고 자기 라우트를 갖지 않는다. 챕터 맥락이 사라지지 않는다.
- 미리보기 창은 현재 챕터를 `chapter-codec` + `browser-xml-adapter` 로 XHTML 로 만들어 `postMessage` 로 iframe 에 보낸다. iframe 은 다른 사이트인 별도 Vercel 프로젝트(`apps/preview`)이고, 받은 XHTML 의 노드를 본문에 바꿔 넣는 우리 스크립트 하나만 있다. `sandbox="allow-scripts"` 라 출처가 `null` 이고, CSP 는 우리 파일 말고 모든 스크립트와 요청을 막는다. 편집기의 CSP 는 `frame-src` 로 프레임이 다른 사이트로 옮겨 가지 못하게 한다(ADR-0013, §11).
- 책 스타일은 값으로 본문과 함께 보내고, CSS 는 `apps/preview` 가 `@epub/epub/book-style` 의 `bookStyleCss` 로 만든다. 편집기가 CSS 글자를 보내지 않으므로 프레임에 아무 규칙이나 넣을 수 없다. 리더 앱을 흉내 내는 스타일은 빌드할 때 담는다. 두 프로젝트는 같은 커밋에서 함께 배포한다. 순서가 어긋난 잠깐 동안 값이 없거나 틀리면 「기본」으로 그린다.
- 집필 화면은 `<html>` 에 `data-book-color` 를 적어 색 토큰의 값을 그 책의 것으로 바꾼다. 색을 고르고 읽는 곳은 `features/bookColor` 하나다(ADR-0028).
- 편집기의 TipTap 스키마는 §5.4 의 이름을 그대로 쓴다. 저장하는 문서가 `validateShape` 를 통과하는지 속성 테스트로 본다.

---

## 7. 가져오기 흐름

### 7.1 비동기 파이프라인

가져오기는 항상 비동기다(ADR-0021). 압축 업로드 상한은 **80 MB**(올리기 주소가 막고, `parseEpub` 도 `file-too-large` 로 거절한다), 파싱 중에는 압축 해제 상한(200 MB / 1 MB 를 넘는 항목은 100배 / 항목 10 000개)이 걸린다.

```text
브라우저                     Convex                                   Vercel 작업자
────────                     ──────                                   ─────────────
1. imports.requestUpload →   동시 가져오기·프로젝트 수·용량 한도 확인, 크기 ≤ 80 MB
   ({ byteSize, requestKey })  files(reserved), imports(awaiting-upload) 행 생성
                             { importId, 올리기 주소(10분) } 반환
2. 주소로 .epub PUT ─────────────► Vercel Blob (경로·크기·형식·만료는 Blob 이 집행)
3. imports.begin(importId) → head() 로 크기·ETag 확인, files → stored
                             imports → pending, 마감 함수 예약
                             작업자 호출 action 예약          →       202 로 답하고 이어서 처리
4. imports 행 구독       ←   status 갱신                      ←       단계마다 jobMutation
5. done → 가져오기 보고서
```

호출 action 이 작업 토큰을 만들어 해시를 적고, 원문을 작업자에게 보낸다. 요청은 `POST {WORKER_URL}/jobs/{import|export}`, `Authorization: Bearer {WORKER_SECRET}`, 본문은 `{ jobId, token, deadlineAt, convexUrl }` 이고 202 만 받은 것으로 본다. 30초 안에 답이 없거나 리다이렉트로 답해도 실패다. 원본 EPUB 의 읽기 주소는 본문에 없고, 작업자가 작업을 잡은 뒤 `jobAction` 으로 받는다. 두 환경 변수 가운데 하나라도 없으면 부르지 않고 `worker-not-configured` 로 끝낸다. `imports.begin` 을 다시 부르면 `awaiting-upload` 가 아닌 가져오기는 지금 상태를 그대로 돌려준다. 호출이 실패하면 action 이 같은 토큰으로 한 번 더 부르고, 그래도 안 되면 `failed`(`worker-unreachable`)로 바꾼다. 답만 잃고 작업자가 이미 잡은 작업은 그대로 둔다. 작업자는 먼저 `jobMutation` 하나로 작업을 잡는다. `pending` 을 `parsing` 으로(내보내기는 `packaging` 으로) 바꾼 쪽만 일하고, 나머지는 "끝남"이라는 답을 받고 멈춘다. 그래서 두 번 불려도 하나만 일한다.

**사라진 호출은 다시 부른다.** action 은 도중에 죽어도 Convex 가 다시 돌리지 않는다. 배포의 초당 쓰기 한도에 걸려 해시를 적는 mutation 이 예외로 끝날 때도 그렇다(§10.3). 그래서 mutation `jobs.recallIfLost` 를 두 곳에서 함께 예약한다.

| 예약하는 때 | 확인하는 때 | 찾는 것 |
|---|---|---|
| 호출 action 을 예약할 때 | 20초 뒤 | 해시를 적기 전에 사라진 호출 |
| 해시를 적을 때(같은 트랜잭션) | 75초 뒤 | 해시를 적은 뒤에 사라진 호출, 202 로 답하고 작업을 잡지 않은 작업자 |

확인할 때 작업이 아직 `pending` 이고 해시가 예약할 때와 같으면 새 토큰으로 다시 부른다. 처음 부른 것까지 네 번이고, 네 번째도 사라지면 `failed`(`worker-never-claimed`)로 바꾼다. 해시는 작업이 `pending` 이고 예약할 때 본 해시가 그대로일 때만 바꾼다. 그래서 이미 잡은 작업자의 토큰은 그대로이고, 늦게 시작한 앞의 호출은 새 호출을 덮지 못한다. 토큰이 바뀐 뒤 늦게 온 작업자는 `invalid-job-token` 을 받고 일하지 않는다. 늦게 실패한 앞의 호출도 제 해시가 행에 없으면 작업을 실패로 바꾸지 않는다. 75초는 한 토큰으로 두 번 부르는 60초보다 길다. 마감은 늦추지 않으므로 다시 부른 작업자는 그만큼 짧게 쓴다. 예약 인자에는 해시만 있고 토큰은 없다. 예약한 mutation 은 쓰기 한도에 걸려도 Convex 가 다시 돌린다. 2026-12-27 로컬 백엔드에서 두 번째 호출까지 한도에 걸려 죽게 하자, 시작하고 41초 뒤에 세 번째 호출이 작업자에게 닿았다.

작업자는 이렇게 답한다.

| 답 | 언제 |
|---|---|
| 202 | 받았다. 이것만 성공이다 |
| 401 | 비밀이 없거나 틀리다. 경로와 상관없이 가장 먼저 본다 |
| 404, 405 | 다른 경로, `POST` 가 아닌 메서드 |
| 400 | 본문이 약속과 다르거나 `convexUrl` 이 이 배포의 `CONVEX_URL` 과 다르다 |

편집기에서 올린 SVG 를 정화하는 `/svg/sanitize` 도 같은 순서로 확인한다. 작업과 달리 정화를 마친 뒤에 답한다(§8.1).

401, 404, 405 는 본문을 읽지 않고 답한다. 작업자는 같은 요청이 두 번 온 것을 스스로 가리지 않고 작업을 잡는 mutation 에 맡긴다.

받은 뒤의 일은 `runJob` 이 감싼다(`apps/worker/src/job.ts`).

- **끝났다는 답(`ended`)이나 `job-deadline-exceeded` 예외**를 들으면 처리기를 멈추고 조용히 돌아온다. 아무것도 적지 않는다.
- **시간 제한.** 함수가 300초에 죽으므로 280초나 작업의 마감 가운데 이른 때에 `signal` 을 중단한다. 처리기는 오래 걸리는 일에 모두 이 신호를 건다. Convex 를 한 번 부르는 데는 60초까지 기다린다. 신호가 중단된 뒤에도 실패는 따로 10초를 두고 적는다.
- **잡았는지 모르는 채 난 오류**에는 실패를 적지 않는다. 같은 요청을 받은 다른 쪽이 일하고 있을 수 있다. 아무도 잡지 못했으면 마감에 끝난다.

- **마감은 시작하고 15분 뒤다.** 한 번에 닿은 작업에는 Vercel Pro 의 800초에 호출 두 번(60초)을 더한 것보다 길고, 진행 중인 내보내기가 읽는 버전을 지키는 1시간보다 짧다(ADR-0023). 넘기면 `deadline-exceeded` 로 끝난다.
- **올리기가 실패하면** 화면이 먼저 `imports.begin` 으로 파일이 올라갔는지 묻고, `file-not-uploaded` 일 때만 다시 올린다. 그래도 안 되면 `imports.cancel` 을 부른다. `awaiting-upload` 인 가져오기를 `failed` 로, 파일을 `deleting` 으로 바꾼다. 부르지 못하고 탭이 닫히면 버려진 업로드 정리가 약 2시간 안에 같은 일을 한다.
- **`imports.begin` 의 확인이 실패하면** 같은 길로 끝낸다. 파일이 아직 없을 때만 `awaiting-upload` 로 두고 다시 올리라고 답한다.
- **화면이 받는 답.** `imports.requestUpload` 는 `{ importId, uploadUrl }` 이고, 이미 시작한 요청 키면 `uploadUrl` 이 `null` 이다. `imports.begin` 과 `imports.cancel` 은 지금 상태를 준다. 시작한 가져오기는 취소되지 않고 그 상태를 그대로 돌려준다. 아직 올리지 않았으면 `begin` 이 `file-not-uploaded` 예외다. 빈 파일과 80 MB 를 넘는 파일은 `failed`(`file-empty`, `file-too-large`)로 끝난다.
- **새로고침한 뒤 다시 찾기.** `imports.list` 가 소유자의 진행 중인 가져오기를 모두, `done` 과 `failed` 를 최근 5건씩 준다. `by_owner_and_status` 인덱스로 읽으므로 「최근」은 끝난 때가 아니라 올리기를 요청한 때로 센다. 답도 그 순서로 최근 것부터 온다. 오래 걸린 가져오기가 도는 동안 뒤에 시작한 다섯 건이 먼저 끝나면, 그것은 끝나는 순간 목록에 없다. 보고서는 `imports.ofProject` 로 찾는다. 끝난 때로 고르려면 인덱스가 하나 더 필요하다. 5건을 고른 뒤에 프로젝트가 활성이 아닌 `done` 을 빼고, `duplicate` 는 읽지 않는다. 답의 모양은 `docs/SCREENS.md` §7 에 있다. 지난 시간으로 거르는 일은 화면이 한다. query 는 시계를 읽지 않는다. `imports.ofProject` 는 프로젝트를 만든 가져오기의 id 나 `null` 을 준다(`docs/SCREENS.md` §8).
- **진행 조회**는 `imports.get` 이다. `{ progress, warnings, omittedWarnings }` 를 준다. 토큰 해시와 마감은 빼고, `projectId` 는 `done` 일 때만 준다.
- **시작할 때의 오류 코드**는 `import-limit-reached`(동시 3), `project-limit-reached`(20), `file-quota-exceeded`(5 GB), `file-too-large`(80 MB), `invalid-file-size`, `invalid-request-key`(빈 값이거나 100자 초과)다.
- **프로젝트 수 한도**는 활성 프로젝트와 진행 중인 가져오기를 더해 센다. 새로 만들기, 되살리기, 가져오기 시작이 같은 도우미로 센다. 그래서 드러낼 때 한도를 넘지 않는다.

### 7.2 서버 단계

작업자가 단계마다 `imports.progress.status` 를 갱신해 화면이 진행을 그린다.

| # | 단계 | 동작 | 실패 모드 |
|---|---|---|---|
| 1 | **아카이브 스트림 열기** | 원본을 서명 주소로 읽으며 sha256 을 계산하고, ETag 가 등록한 값과 같은지 보고, 해시를 `jobMutation` 으로 적는다(§7.4). 그 다음 스트림으로 압축을 풀며 세 상한 집행. 압축 해제 합계 ≤ 200 MB, 항목별 압축률 ≤ 100배(1 MB 이하로 풀리는 항목은 보지 않음), 항목 수 ≤ 10 000. 정규화한 경로가 아카이브 루트를 벗어나는 항목 거절. `mimetype` 항목과 `container.xml` 검사. | 하드 실패(ETag 불일치, ZIP 폭탄, 경로 탈출, 잘못된 container). |
| 2 | **패키지 읽기** | OPF 를 `node-xml-adapter` 로 파싱. `META-INF/encryption.xml` 에 난독화가 아닌 알고리즘이 있으면 `drm-protected` 하드 실패(ADR-0016). `remote-resources` 속성을 가진 매니페스트 항목 거절. 세로쓰기 거절. EPUB 2 → 3 변환(§7.3). | 하드 실패. |
| 3 | **챕터 변환** | 스파인의 XHTML 마다 `chapter-codec`(`node-xml-adapter`)으로 ProseMirror JSON 변환. 손실 노드는 `paragraph` 로 낮추고 경고. 미디어 오버레이, 고정 레이아웃 메타데이터, 스크립트 내용은 경고와 함께 제거. 변환 뒤 챕터마다 `validateShape(doc)`. | 챕터별 소프트 실패. |
| 4 | **에셋 저장** | 프로젝트를 `importing` 으로 만든다. `encryption.xml` 이 선언하면 IDPF·Adobe 폰트 난독화 해제. SVG 는 DOMPurify `USE_PROFILES: { svg: true, svgFilters: true }` 로 정화. `jobAction` 에서 한 번에 50개까지 올리기 주소를 받아 Blob 에 올린다. 등록도 `jobAction` 이다. `head()` 로 확인한 뒤 mutation 이 파일을 `stored` 로 바꾸며 `assets` 행을 만든다. 지원하지 않는 MIME 은 건너뛰고 경고. | 에셋별 소프트 실패. |
| 5 | **챕터 저장** | 챕터를 여러 `jobMutation` 으로 나눠 쓴다. 한 번에 약 2 MB 까지. 버전의 출처는 `import` 다. mutation 마다 `validateShape` 와 `validateReferences` 를 다시 돌고, 현재 본문과 `import` 버전 두 곳의 이미지 참조를 함께 적는다. | 하드 실패. |
| 6 | **드러내기** | mutation 하나가 원본 EPUB 을 `source-epub` 에셋으로 붙이고, 표지가 있으면 `coverAssetId` 와 표지 참조를 적고, 프로젝트를 `active` 로, 가져오기를 `done` 으로 바꾼다. | 하드 실패. |

**작업자가 부르는 함수.** `jobs.claim` 말고는 모두 `importJob` 에 있다(`packages/backend/convex/importJob.ts`). 모든 호출에 `{ jobId, token }` 을 함께 넣는다. 답은 `{ ended: false, value }` 이거나 `{ ended: true }` 이고, 뒤의 것이면 아무 단계에서나 멈춘다(§5.2). 적힌 순서대로 부른다.

| # | 함수 | 인자 | `value` 와 규칙 |
|---|---|---|---|
| 1 | `jobs.claim` (mutation) | 없음 | `null`. 작업을 잡는다 |
| 2 | `getSource` (action) | 없음 | `{ url, etag, byteSize }`. 주소는 마감까지 듣는다 |
| 3 | `recordHash` (mutation) | `sha256`: 소문자 16진수 64자 | `null`. 같은 작가의 진행 중인 가져오기가 같은 파일이면 `duplicate` 로 바꾸고 「끝남」으로 답한다(§7.4) |
| 4 | `createProject` (mutation) | `title`, `language`, `metadata`: `Book` 의 것 그대로 | `null`. 상태가 `persisting` 이 된다. 상한을 넘는 필드는 줄이고 경고한다 |
| 5 | `requestAssetUploads` (action) | `uploads`: `{ kind, contentType, byteSize }` 를 **50개까지**. `kind` 는 `image`, `cover`, `font` | 순서대로 `{ fileId, uploadUrl }` 이나 `{ error }`. 주소는 마감까지 듣는다. `contentType` 과 같은 형식으로 PUT 한다. 오류는 `file-empty`, `file-too-large`, `file-type-not-allowed`. 작가의 저장 한도를 넘으면 묶음 전체가 `file-quota-exceeded` 예외다. 그 코드로 `fail` 을 부른다 |
| 6 | `registerAssets` (action) | `fileIds`: 서로 다른 것 **50개까지** | 순서대로 `{ assetId }` 나 `{ error }`. 크기와 형식을 Blob 에서 확인한다(§8.1). 오류는 `file-not-uploaded`(다시 올리고 다시 부를 수 있다), `file-empty`, `file-too-large`, `file-type-mismatch`, `image-size-unknown`, `image-too-many-pixels`(거절하고 지운다), `file-not-reserved`(이미 지운 파일) |
| 7 | `writeChapters` (mutation) | `first`: 첫 챕터의 번호(0부터), `chapters`: `{ title, doc }`. `doc` 은 본문의 JSON 글자 | `null`. 한 번에 **100챕터, `doc` 합계 UTF-8 2 000 000바이트, 챕터마다 센 이미지의 합 500장**까지. 책 전체는 8 192챕터까지 |
| 8 | `writeToc` (mutation) | `entries`: `flattenToc(book.toc)` | `null`. 챕터를 모두 쓴 뒤 한 번. `Book.toc` 가 없으면 부르지 않는다 |
| 9 | `finish` (mutation) | `chapterCount`, `coverAssetId?`, `warnings`: `{ code, chapter?, path?, count }`, `omittedWarnings` | `null`. 책을 드러낸다. `chapterCount` 가 저장된 수와 다르면 `wrong-import-step` 이다 |
| - | `fail` (mutation) | `error`: 정해진 코드 | `null`. 책을 가져올 수 없을 때 어느 단계에서든 부른다 |

- **다시 부르기.** 답을 잃으면 같은 인자로 다시 부른다. `writeChapters` 는 이미 쓴 번호를 지나가고, `registerAssets` 는 등록한 파일의 같은 id 를 준다. 거절된 파일의 이유는 두 번째부터 `file-not-reserved` 다. `requestAssetUploads` 는 부를 때마다 새 파일을 예약하고 용량을 잡는다. 쓰지 않은 예약은 정리가 지운다(§5.7). `finish` 와 `fail` 은 두 번째부터 「끝남」이다.
- **`jobs.claim` 은 다시 부르지 않는다.** 두 번째부터 「끝남」이라 자기가 잡았는지 알 수 없다. 답을 잃으면 `getSource` 를 부르지 말고 멈춘다. 다른 호출이 잡았을 수 있다. 마감에 실패로 끝난다.
- **올리기 주소는 한 번만 듣는다.** 덮어쓰기를 막아 두었다. PUT 의 답을 잃으면 다시 올리지 말고 `registerAssets` 로 확인한다. `file-not-uploaded` 면 같은 주소로 다시 올릴 수 있지만 작업자는 다시 올리지 않고 그 이미지를 뺀다.
- **마감이 지나면** `job-deadline-exceeded` 예외다. 멈추고 `fail` 도 부르지 않는다. Convex 가 스스로 실패로 끝낸다.
- **쓰기 속도.** 배포 하나가 1초에 4 MiB 까지 쓴다. 넘으면 `ConvexError` 가 아닌 `TooManyWrites` 오류가 온다. 책 하나를 쉬지 않고 써도 걸린다. 작업자는 0.5초부터 0.5초씩 늘려 쉬며 같은 인자로 모두 여덟 번까지 부른다. 60초 동안 답이 없는 호출은 다시 부르지 않고 실패로 끝낸다. 챕터는 한 번에 하나씩 순서대로 보낸다.
- **이미지.** 챕터 문서의 `image.src` 는 `registerAssets` 가 준 id 로 바꿔 보낸다. 받지 못한 이미지는 작업자가 본문에서 빼고 대체 텍스트를 남기고 그 챕터의 `image-removed` 로 알린다. 본문에 나오지 않는 이미지나 폰트는 이을 챕터가 없어 `asset-skipped` 로 센다. 빼지 않으면 `image-not-found` 로 챕터를 쓰지 못한다.
- **표지**는 `cover` 로 올린 에셋이다. 본문에도 나오면 같은 id 를 쓴다. 표지가 될 수 없는 형식(GIF, SVG)은 본문에 나올 때만 `image` 로 올리고, `coverAssetId` 를 비우고 `cover-skipped` 로 알린다.
- **SVG** 는 `svg-sanitize` 의 출력을 그대로 올린다. 서버는 그 출력의 처음(`<?xml version="1.0" encoding="UTF-8"?>`, 줄바꿈, `<svg`)과 같은 것만 SVG 로 알아본다. 정화했다는 증명은 아니다. 정화는 작업자의 책임이다.
- **챕터를 쓸 수 없으면** 그 호출은 아무것도 쓰지 않고 `{ code, chapter }` 를 던진다. `chapter` 는 0부터 센 번호다. 이미지의 `src` 는 파일 이름일 수 있어 담지 않는다.
- **저장할 수 없는 목차는 버린다.** 저장하는 크기(§5.1)를 넘으면 `toc-too-large`, 모양이 틀리면 `toc-unusable` 경고를 남기고, 내보낼 때 챕터 제목으로 만든다. 목차 때문에 책을 거절하는 것보다 낫다. 8 192줄을 넘는 목차는 Convex 가 인자로 받지 않는다. 작업자가 `writeToc` 를 부르지 않고 `finish` 의 경고에 `toc-too-large` 를 넣는다.
- **경고**의 `code` 는 `BookWarningCode` 와 위의 `cover-skipped`, `toc-too-large` 다. `chapter` 는 0부터 센 번호, `path` 는 챕터 문서 안의 자리다. 문구는 서버가 코드로 만든다(`lib/importWarnings.ts`). 원고 글자와 파일 이름이 들어올 자리가 없다. 작업자는 `Book` 의 경고와 저장하며 생긴 경고를 챕터와 코드마다 한 건으로 합치고, 원고를 잃은 것부터 500건까지 보낸다. 나머지의 수는 `Book` 의 것과 더해 `omittedWarnings` 로 보낸다. 배열은 8 192개까지다.
- **`fail` 의 코드**는 `lib/importErrors.ts` 에 있다. `EpubError` 의 코드는 그대로, `ZipError`, `OpfError`, `XmlError` 의 코드는 앞에 `zip-`, `opf-`, `xml-` 을 붙인다. 원본을 읽는 문제는 `source-changed`(ETag 가 다르다)와 `source-unreadable`, 상한은 `too-many-chapters` 와 `file-quota-exceeded`, 나머지는 모두 `internal-error` 다. 오류의 글은 보내지 않는다.
- **작업자의 버그를 알리는 오류**는 `wrong-import-step`(단계를 건너뜀), `chapter-batch-too-large`, `too-many-files`, `file-repeated`, `invalid-file-size`, `invalid-cover`, `invalid-job-arguments`, `not-found` 다. 다시 불러도 같다.

**작업자의 처리**(`apps/worker/src/import.ts`)

- **이미지는 20개까지 함께 올린다.** 50개나 20 MB 마다 주소를 받고 등록한다. `sin1` 에서 100 KB 하나를 올리는 데 중앙값 2.1~2.5초가 걸려, 하나씩 올리면 이미지 500장에 17분이 넘는다(계산값). 스무 개씩 함께 올리니 50개가 6.6초였다(2026-12-28). Blob 이 429 로 답하면 1초 쉬었다가 제한 시간까지 다시 올린다. 하나를 올리는 제한은 30초, 원본을 읽는 제한은 60초다. 하나가 거절되면 그 이미지만 빠지고, 제한을 넘기면 Blob 이 멈춘 것으로 보고 가져오기를 끝낸다. 파일마다 30초씩 기다리면 작업의 시간이 다 된다.
- **SVG 정화는 책 하나에 합쳐서 100초까지다.** 다른 작업의 SVG 뒤에서 기다린 시간도 센다. 다 쓰면 나머지 SVG 를 빼고 알린다. 도중에 끊지 않으므로 마지막 하나가 22초를 더 쓸 수 있다. 정화 스레드가 아예 뜨지 않으면 SVG 를 빼지 않고 `internal-error` 로 끝낸다.
- **뺀 이미지의 자리에는 문단을 둔다.** 대체 텍스트와 캡션을 담고, 둘 다 없으면 빈 문단이다. 블록의 수가 그대로라 읽을 때 만든 경고의 `path` 가 어긋나지 않는다. 한 챕터의 501번째부터의 이미지도 뺀다. 뺀 이미지의 글 때문에 본문이 상한을 넘으면 그 글을 버리고, id 때문에 넘으면 `chapter-too-large` 로 알리고 빈 챕터를 둔다.
- **본문은 JSON 바이트로 들고 있는다.** 본문이 상한에 가까운 책은 문서의 객체가 1 GB 를 넘는다. 그대로 들고 SVG 를 정화하면 2 GB 를 넘는다. 책을 읽은 뒤에는 V8 의 메모리 회수를 한 번 직접 부른다. 부르지 않으면 버린 객체가 남은 채로 정화 스레드가 제 힙을 채운다.
- **잰 메모리**(2026-12-27, Linux arm64 컨테이너, Node 24.24.0, 메모리 2 279 MB 에 스왑 없음, 작업자만, Convex 와 Blob 은 가짜). §11.1 의 최악의 SVG 둘을 넣은 책으로 쟀다.

  | 책 | 최대 메모리 |
  |---|---|
  | 76 MB, 1 000챕터 | 1 430, 1 463 MB |
  | 67 MB, 푼 크기가 상한인 200 MB 가까이 | 1 657, 1 699 MB |
  | 69 MB, 짧은 문단 약 150만 개 | 1 591, 1 584 MB. 회수를 부르지 않으면 메모리가 모자라 죽는다 |
  | 69 MB, 빈 문단 약 430만 개 | 1 507 MB |
  | 31 MB, 1 000챕터, 이미지 500장 | 464 MB |

  macOS 의 최대 RSS 는 같은 책이 1.3~2.5 GB 로 흔들려 쓰지 않는다. 큰 가져오기 둘이 한 인스턴스에서 겹친 값은 아래의 실제 배포에 있다.
- **잰 시간**(같은 날, 같은 컨테이너에 CPU 하나, 묶은 작업자를 Vercel 과 같은 Node 옵션으로, 로컬 Convex 백엔드, Blob 은 같은 컴퓨터의 가짜). 76 MB 책은 27.7초와 37.6초(읽기 3, 에셋 16~24, 챕터 8~10), 최대 메모리 1 357, 1 450 MB 다. 1 000챕터와 이미지 500장인 책은 12.8초와 16.8초다. 본문이 상한에 가까운 두 책은 한 번 재서 54.3초와 57.8초, 최대 1 682 MB 다. CPU 를 0.6개로 줄이면 76 MB 책은 58.9초이고, 최악의 SVG 하나가 22초에 걸려 빠졌다. Vercel 이 네 배 느려도 76 MB 책은 약 150초, 1 000챕터 책은 약 67초, 가장 무거운 책은 약 231초로 280초 안이다(계산값). 실제 Blob 에 올리는 시간은 들어 있지 않다.
- **잰 값, 실제 배포**(2026-12-28, `epub-worker-dev` 와 개발 Convex, 함수 `sin1`, 한 번씩). 첫 줄은 `VERIFY_IMAGES=500 pnpm --filter @epub/worker verify-jobs large`, 둘째 줄은 `verify-jobs heavy` 로 다시 잰다. 셋째 줄은 `heavy` 둘과 `verify-live svg images` 를 따로 띄워 겹쳤다.

  | 책 | 작업자 시간 | 읽기 / 에셋 / 챕터 | 최대 메모리 |
  |---|---|---|---|
  | 73 MB, 1 000챕터, 이미지 500장 | 141.8초 | 4.3 / 119.0 / 17.8초 | 485 MB 이하 |
  | 70 MB, 1 000챕터, 9 MB 이미지 5장, 최악의 SVG 둘 | 117.0초 | 4.3 / 95.1 / 17.0초 | 1 224 MB |
  | 바로 위의 책 둘을 한 인스턴스에서 함께 | 92.7, 107.3초 | 4.0 / 70.5 / 17.4초, 3.8 / 83.2 / 17.4초 | 1 678 MB |

  메모리는 인스턴스가 뜬 뒤의 최댓값이다. 셋째 줄은 작은 SVG 등록도 겹쳤고 모두 성공했다. 둘째 줄에서는 SVG 둘 가운데 하나가 빠졌고 셋째 줄에서는 모두 남았다. **SVG 하나의 22초 제한은 상한까지 채운 입력에 빠듯하다.** 이미지 500장에서 `requestAssetUploads` 는 한 번에 최대 1.7초, `registerAssets` 는 3.9초로 60초 안이다. 280초의 절반을 쓰므로 이미지가 1 000장에 가까우면 시간이 모자랄 수 있다(계산값).

**백엔드만 잰 값**(2026-12-27, 로컬 Convex 백엔드, Apple silicon, 한 번씩, 벽시계). 챕터 1 000개(26 KB 씩)와 이미지 500장인 책은 잡기부터 드러내기까지 13.3초이고, `writeChapters` 14번은 중앙값 0.79초, 최대 1.7초다. 그 가운데 한 번은 쓰기 속도 한도에 걸려 다시 불렀다. 제목이 가장 긴 8 192챕터 책은 13.3초, `finish` 0.24초다. 이미지 500장을 한 번에 쓰는 챕터와 빈 문단으로만 채운 본문도 들어갔다. 트랜잭션 한도에 걸린 호출은 없었다. Blob 은 가짜였으므로 파일을 올리는 시간은 들어 있지 않다.

하드 실패와 마감 초과는 같은 길을 간다. `imports.progress.status='failed'` 로 바꾸며 이유를 적고 `projectId` 를 비운다. `importing` 프로젝트가 있으면 `purging` 으로 바꾸고, 원본 파일을 `deleting` 으로 바꾼다. 작업자가 늦게 올린 파일도 `files` 행이 먼저 있으므로 같은 정리에 걸린다. 작가는 만들다 만 프로젝트를 보지 못한다.

**챕터 변환 규칙**(`packages/chapter` 의 `chapter-codec`). `writeChapter` 가 쓴 파일을 `readChapter` 로 읽으면 뜻이 같은 문서(§5.4)가 나온다. 이미지의 주소와, 아래에서 링크를 빼거나 이스케이프한 주소만 다르다.

*쓰기*

- **페이지의 제목, 언어, 스타일시트는 부르는 쪽이 준다.** 챕터 문서에는 없는 값이다. 코덱은 받은 것을 `<title>`, `lang`, `<link>` 로 적는다. `epub-build` 와 미리보기가 같은 스타일시트를 넘겨야 화면이 같다. 챕터 제목은 `<title>` 에만 들어가고 본문에는 나오지 않는다. 빈 `<title>` 은 epubcheck 오류라 제목이 비었으면 `-` 를 적고 `data-untitled` 를 붙인다. 읽을 때는 이 표시가 있는 것만 빈 제목으로 되돌린다.
- **`image.src` 는 부르는 쪽이 준 함수로 바꾼다.** 내보내기는 아카이브 안의 상대 경로, 미리보기는 서명된 주소다. 읽을 때도 같다. 가져오기는 아카이브 안 경로를 주고, 책에 없는 이미지는 빼고 대체 텍스트를 남긴다.
- **각주**는 `<a epub:type="noteref">` 와 `<aside epub:type="footnote">`, **루비**는 `<ruby>` 와 `<rt>`, **이미지**는 `<figure>` 와 `<figcaption>` 이다. 루비는 언제나 가장 바깥 마크다. 일부에만 굵게가 붙어도 `<ruby>` 하나로 남는다.
- **정렬**은 `class="align-center"` 같은 클래스와 책 스타일로, **첨자**는 가장 안쪽의 `<sup>` 와 `<sub>` 로 적는다. 가운데와 오른쪽은 첫 줄을 들여 쓰지 않는다.
- **화면에 보이는 줄과 공백을 지킨다.** HTML 은 줄 끝의 `<br/>` 하나를 그리지 않는다. 그래서 빈 문단은 `<p><br/></p>` 이고, 줄바꿈으로 끝나는 문단에는 `<br/>` 을 하나 더 적는다. 이어진 공백처럼 HTML 이 합치는 공백이 있는 문단에만 `style="white-space: pre-wrap"` 을 붙인다.
- **링크 주소.** `new URL()` 은 `?a[]=1`, `100%`, `https:e.com` 을 받아들이지만 epubcheck 는 오류로 본다. 쓸 수 없는 글자는 퍼센트로 바꿔 적고, 그래도 주소가 아니면 링크를 빼고 글자를 남긴다.

*읽기*

- **글자를 잃지 않는 것이 먼저다.** 모르는 요소는 벗기고 글자를 남긴다. `<div>`, `<section>`, `<span>` 처럼 배치와 서식만 담는 요소와 클래스는 경고하지 않는다. 거의 모든 책에 있어 다른 경고가 묻힌다.
- **스타일시트에서는 정렬과 첨자만 읽는다.** 시중의 책은 정렬을 거의 클래스로 준다. 굵기 같은 다른 서식은 `style` 속성에 적힌 것만 읽는다(굵기, 기울임, 밑줄, 취소선, `white-space`).
- **정렬**은 `align` 속성, `<center>`, 스타일시트, 우리 클래스(`align-*`), `style` 의 `text-align` 에서 읽고 뒤의 것이 이긴다. 안쪽 문단은 바깥 요소의 정렬을 물려받는다. 각주는 물려받지 않는다. 표와 이미지의 `align` 은 놓는 자리라 읽지 않는다. 스타일시트의 왼쪽과 양쪽은 책 전체의 모양인 경우가 많아 정하지 않은 것으로 읽는다. 문단마다 옮기면 작가가 고르지 않은 정렬이 모든 문단에 남는다.
- **첨자**는 `<sup>`, `<sub>`, `vertical-align` 의 `super` 와 `sub` 다. 각주 참조를 감싼 첨자는 참조의 모양이므로 괄호까지 통째로 뺀다.
- **경고는 챕터마다 코드 하나에 한 건이다.** `{ code, path, count }` 이고 `path` 는 그 코드가 처음 나온 블록의 자리다. 남은 블록이 없으면 바로 뒤, 그것도 없으면 바로 앞 블록이다. 링크가 수천 개인 목차 챕터도 경고는 하나다. 요소 이름과 원고 글자는 담지 않는다. `imports.warnings`(§5.1)의 문구는 부르는 쪽이 코드로 만든다.
- **각주**는 `epub:type` 이나 `role` 로 각주나 미주라고 적힌 블록이다. 어디에 있든 문서 끝으로 모은다. 같은 파일 안의 표시만 잇는다. `ch1.xhtml#n1` 처럼 제 파일 이름을 적은 표시도 알아보도록 부르는 쪽이 파일 이름을 준다. 다른 파일에 모은 각주와 표시 없이 링크로만 만든 각주는 보통 글자로 남는다.
- **루비의 읽기**(`<rt>`)도 본문과 같은 규칙으로 읽고 글자만 남긴다. 스크립트는 빠지고, 읽기에 있던 링크와 이미지는 경고한다.
- **이미지**가 문단 속에 있으면 문단을 나눈다. 책 밖을 가리키거나 `data:` 인 이미지는 빼고 대체 텍스트를 남긴다. SVG 는 안의 이미지와 글만 꺼낸다.
- **책 안을 가리키는 링크**는 스키마에 없어 글자만 남긴다.
- **유니코드 정규형은 바꾸지 않는다.** 비교할 때만 어댑터의 `canonicalizeXHTML` 이 NFC 로 맞춘다.
- 결과는 언제나 `validateShape` 를 통과한다. XML 이 깨졌으면 `XmlError`, 상한을 넘으면 `ChapterError` 다. 어느 쪽이든 그 챕터만 소프트 실패한다. 긴 주소 하나가 글자 조각 수천 개에 붙어 커지는 입력은 읽는 도중에 `body-too-large` 로 멈춘다.

**책을 읽는 규칙**(`packages/epub` 의 `parseEpub`). 위 표의 1~4단계에서 저장과 네트워크를 뺀 부분이다.

- **글자의 인코딩**은 선언보다 바이트를 먼저 믿는다. UTF-8 로 읽히면 `euc-kr` 이라고 적혀 있어도 UTF-8 이다. 아니면 선언대로 읽는다. 다만 `iso-8859-1` 같은 한 바이트 인코딩은 무엇이든 읽어 버리므로, UTF-8 의 여러 바이트 글자가 깨진 바이트보다 많으면 UTF-8 로 본다. 그래도 깨진 바이트가 있으면 그 글자만 `U+FFFD` 로 바꾸고, 챕터면 `text-damaged` 를 알린다.
- **파일을 찾을 때** 이름을 NFC 로 맞춘다. 에셋의 `id` 와 `image.src` 는 아카이브에 적힌 그대로의 경로다.
- **스파인에 있어도 챕터가 되지 않는 문서**가 둘이다. OPF 의 목차 문서, 그리고 이미지 하나 말고 글자가 없는 표지 페이지다. 표지 페이지는 랜드마크나 `guide` 가 가리키는 것이고, 그런 표시가 없으면 첫 문서에 OPF 의 표지 이미지만 있을 때다(Project Gutenberg 의 책이 그렇다). 그 이미지는 `coverId` 로 남는다. OPF 의 표지와 다른 그림을 보여 주는 페이지는 빼면 그 그림이 사라지므로 챕터로 남긴다. 이것을 빼지 않으면 내보내고 다시 가져올 때마다 챕터가 는다.
- **읽지 못한 챕터**는 빈 문단 하나짜리 챕터로 제자리에 둔다. 빼면 작가가 어느 화가 없어졌는지 알 수 없고 목차가 어긋난다. 경고는 `chapter-broken` 이나 `chapter-too-large` 다. 읽은 챕터가 하나도 없으면 책을 `no-chapters` 로, 모두 상한을 넘은 탓이면 `chapters-too-large` 로 거절한다. 책에 파일이 없는 스파인 항목은 채울 것이 없어 빼고 센다.
- **챕터 제목**은 목차에서 그 챕터를 처음 가리킨 항목, 없으면 `<title>`, 없으면 본문의 첫 제목이다. 셋 다 없으면 빈 글자다. 우리가 내보낸 책의 「제목 없음」에는 `data-untitled` 가 붙어 있어 빈 글자로 읽는다.
- **목차**의 조각(`#…`)은 버리고 챕터 번호로 가리킨다. 목차가 없거나 깨졌으면 `Book.toc` 도 없다. 내보낼 때 챕터 제목으로 만든다.
- **세로쓰기**는 `html` 이나 `body` 에 걸린 `writing-mode`, 또는 OPF 의 `primary-writing-mode` 로 안다. 챕터 하나라도 세로쓰기면 책을 거절한다. 스타일시트에서 글자만 찾지 않는다. 가로쓰기 책도 세로쓰기 규칙을 함께 넣고 클래스로 고르는 경우가 많다. 선택자의 구체성과 `body` 를 감싼 `html` 의 조건까지 견준다. `alternate stylesheet`, 인쇄용이나 Kindle 전용 `media`, 걸리는지 알 수 없는 선택자(속성, 형제)는 보지 않는다. `!important` 도 따지지 않는다. 본문 안쪽 요소에만 건 세로쓰기는 알아보지 못한다.
- **정렬과 첨자의 스타일시트**는 `p`, `.c`, `p.c` 꼴의 선택자만 본다. `.a p` 처럼 조상을 봐야 하는 선택자와 `!important` 는 따지지 않는다. 책 하나에서 규칙 수에 상한이 있어 규칙이 많은 책이 읽기를 늦추지 못한다.
- **폰트**는 매니페스트에 적힌 형식 대신 첫 네 바이트로 알아본다. 난독화를 풀 열쇠가 맞는지도 이것으로 확인한다. 편집기가 받는 WOFF2 만 주고 TTF, OTF, WOFF 와 풀리지 않은 폰트는 빼고 경고한다. 남기면 내보내기가 `unsupported-asset` 으로 실패한다. 본문의 글꼴은 가져오지 않으므로(스타일시트에서는 정렬과 첨자만 읽는다) 화면이 달라지지는 않는다.
- **언어**가 없거나 태그의 모양이 아니면 `und`(정해지지 않음)로 두고 `language-unknown` 을 알린다. `ko_KR` 은 `ko-KR` 로 고친다. **제목**이 없으면 빈 글자다. 내보내기 전에 작가가 채운다.
- **이미지의 형식**은 매니페스트보다 첫 바이트를 먼저 믿는다. JPEG 을 `.png` 로 적은 책을 그대로 내보내면 epubcheck 오류가 나고, SVG 를 `.png` 로 적은 책은 정화를 비켜 간다. PNG, JPEG, WebP, GIF, SVG 가운데 어느 것도 아닌 바이트는 `asset-skipped` 로 알리고 뺀다.
- **SVG** 는 정화하지 않고 `isUnsanitizedSvg` 를 붙여 준다.
- **경고**는 `{ code, chapter?, path?, count }` 이고 챕터와 코드마다 한 건이다. 책 전체의 일에는 `chapter` 가 없다. 500건까지 주고 나머지는 센다. 원고를 잃은 경고가 앞에 온다. 책 전체가 고정 레이아웃이면 챕터마다 알리지 않고 한 번만 알린다.

### 7.3 EPUB 2 → 3 내부 승격

2단계에서 NCX(`toc.ncx`)를 EPUB 3 `nav.xhtml` 로 바꾼다(NCX 가 없으면 스파인과 챕터 제목으로 만든다). OPF2 메타데이터를 OPF3 로 옮긴다(`<dc:creator opf:role>` → `<meta property="role">`). 변환이 끝나면 처음부터 EPUB 3 였던 프로젝트와 구별되지 않는다. 레거시 모드는 없다(ADR-0005).

### 7.4 중복 클릭과 재시도

**두 번 누르기**는 요청 키가 막는다. 브라우저는 파일을 한 번 고를 때 `requestKey` 를 하나 만든다. 같은 키로 `imports.requestUpload` 를 다시 부르면 새 행을 만들지 않고 앞의 `importId` 를 돌려준다. 아직 `awaiting-upload` 면 같은 파일의 올리기 주소도 새로 준다.

**같은 파일을 따로 골라 올린 경우**는 가져오기 행이 둘 생기고 작업자의 첫 단계가 하나로 정리한다.

- 해시는 작업자가 Blob 에서 읽은 바이트로 계산한다. 클라이언트가 보낸 값을 쓰지 않는다.
- 작업자가 해시를 적는 mutation 이 같은 작가의 **진행 중인** 다른 가져오기에 같은 해시가 있는지 본다. 진행 중인 것은 많아야 셋이라 상태로 찾는다. 있으면 뒤에 온 가져오기를 `duplicate` 로 바꿔 `duplicateOf` 에 앞의 id 를 적고, 그 파일을 `deleting` 으로 바꾸고, 작업자에게 멈추라고 답한다. 아직 아무 내용도 쓰지 않은 때다.
- 화면은 `duplicateOf` 를 따라가 앞의 가져오기를 구독한다. 작가에게는 가져오기가 하나로 보인다. 밀려난 내보내기와 같은 방식이다(§10.3).
- 확인과 기록이 한 mutation 이라 두 작업자가 동시에 와도 하나만 남는다.
- 끝났거나 실패한 가져오기는 막지 않는다. 직렬화기 버그를 고친 뒤 같은 파일을 다시 가져올 수 있어야 한다(`docs/REQUIREMENTS.md` §5.3).
- 같은 `importId` 로 `imports.begin` 을 두 번 부르는 경우는 §7.1 이 막는다.

### 7.5 원본 EPUB 보관

가져온 원본 `.epub` 은 `kind='source-epub'` 에셋으로 프로젝트가 살아 있는 동안 남는다. 휴지통에 있는 동안에도 남고, 영구 삭제 때 프로젝트와 함께 지운다.

---

## 8. 편집기 안 에셋 업로드(이미지, 폰트, 표지)

### 8.1 업로드 흐름

```text
1. assets.requestUploads({ projectId, uploads: [{ kind, contentType, byteSize }] })  -- ownerAction, 50개까지
     getOwned(project), 종류별 형식 허용 목록과 크기 상한, 총 저장 한도 확인
     하나라도 어긋나면 아무것도 예약하지 않는다
       image: PNG, JPEG, WebP, GIF, SVG   ≤ 10 MB
       cover: PNG, JPEG, WebP 만          ≤ 10 MB
       font:  WOFF2 만(EOT, TTF, OTF 불가) ≤ 2 MB
     mutation 하나가 files(reserved) 행 생성 → 받은 순서대로 [{ fileId, 올리기 주소(10분) }]
2. 주소로 Blob 에 PUT
3. assets.register({ projectId, fileIds })                                           -- ownerAction, 50개까지
     getOwned(project). 그 프로젝트의 reserved 파일인지 확인. 종류는 예약할 때 적은 값을 쓴다
     하나라도 없거나 자기 것이 아니면 not-found, 두 번 적었으면 file-repeated 로 모두 거절한다
     head() 로 크기와 ETag 확인, 앞 1 MB 를 읽어 매직 바이트로 형식 판별:
       PNG 89 50 4E 47 · JPEG FF D8 FF · WebP RIFF…WEBP · GIF GIF87a/GIF89a · WOFF2 77 4F 46 32
     래스터는 헤더의 width*height > 50MP 면 거절(압축 해제 폭탄 방어). 앞 1 MB 에 크기가 없어도 거절
     mutation 하나가 통과한 것은 files → stored, assets 행 INSERT. 걸린 것은 files → deleting
     → 받은 순서대로 [{ assetId } 또는 { error }]. 하나가 걸려도 나머지는 등록한다
     SVG 는 작업자가 정화한 새 파일을 확인해 에셋으로 만들고, 올린 파일은 지운다(아래)
     아직 올라오지 않은 파일은 reserved 로 남는다. Blob 이 답하지 않으면 예외이고 모두 그대로 남는다
     둘 다 다시 부르면 이어서 끝난다
```

- **여러 파일은 한 번에 예약하고 한 번에 등록한다.** 예약은 언제나, 등록은 실제 크기가 신고보다 작을 때 `ownerUsage` 의 한 행을 고친다. 파일마다 따로 동시에 부르면 서로 부딪히고, Convex 가 스스로 다시 해도 이기지 못한 것이 실패한다(ADR-0020 「찾은 문제」). 화면은 파일이 하나 올라올 때마다 등록하지 않고 모아서 등록한다. 다시 부를 때는 `file-not-uploaded` 인 파일만 보낸다. 다른 이유로 실패한 파일은 정리가 행을 지우고 나면 묶음 전체를 `not-found` 로 만든다.
- **앞 1 MB 는 `blob-store` 의 Node action 하나가 읽고 형식과 화소 수만 돌려준다.** 등록 action 은 기본 런타임이라 메모리가 64 MB 다([Actions](https://docs.convex.dev/functions/actions)). 로컬 백엔드에서 앞 1 MB 를 60개까지 함께 들면 되고 70개에서 메모리 부족으로 끝났다. 파일마다 Node action 을 부르면 등록 한 번이 S16 배포 전체의 동시 한도 64개([Limits](https://docs.convex.dev/production/state/limits)) 가운데 50개를 쓴다. Node action 의 메모리는 512 MB 다.
- **한 번에 50개까지다.** 넘으면 `too-many-files` 다. 주소 50개를 서명하는 데 1초쯤 걸리는 것을 실제 배포에서 쟀다. 묶음의 주소는 모두 10분 뒤에 함께 죽는다. 10 MB 이미지 50개를 그 안에 올리려면 회선이 7 Mbps 쯤이어야 하고, 더 늘리면 느린 회선이 만료에 걸린다.
- 확인은 정해진 위치의 바이트만 읽는 순수 함수다. 이미지를 디코드하지 않는다.
- 화소 수는 형식의 헤더에 적힌 값이다. GIF 는 화면 크기를 읽으므로 프레임이 그보다 커도 알지 못한다.
- **SVG 는 작업자가 정화한 새 파일이 에셋이 된다.** SVG 는 DOM 으로 열어야 한다. 신뢰할 수 없는 파일을 Blob 자격 증명 옆에서 열지 않으려고 작업자에게 맡긴다. 앞 1 MB 로 형식을 보지 않고, `image/svg+xml` 로 예약한 파일은 이미 정화한 것처럼 보여도 모두 보낸다. 다른 이미지는 함께 확인한다.
  1. 등록 action 이 `head()` 로 원본의 크기를 보고, 정화본을 둘 `files` 행을 한 번에 예약한다. 크기는 원본의 두 배에 10 KB 를 더한 값이고 10 MB 를 넘지 않는다. 실제 SVG 1 085개는 정화한 뒤 많아야 39바이트 늘었다.
  2. SVG 하나마다 `POST {WORKER_URL}/svg/sanitize` 로 `{ sourceUrl, uploadUrl }` 을 보내고 답을 기다린다. 비밀은 작업과 같다. 원본의 읽기 주소는 작업자에게만 가고 약 6분 뒤에 죽는다.
  3. 작업자는 `sourceUrl` 이 비공개 Vercel Blob 저장소의 `files/*.svg` 인지, `uploadUrl` 이 Blob API 의 주소인지 본다. 아니면 400 이다. 리다이렉트는 따라가지 않는다. 정화한 뒤(§11.1) 정화본을 올린다.
  4. 등록 action 이 정화본의 크기와 첫머리를 다른 파일처럼 확인한다. mutation 하나가 정화본을 에셋으로 만들고 원본을 `deleting` 으로 바꾼다.

| 작업자의 답 | 뜻 | 등록의 답 | 원본 | 정화본 |
|---|---|---|---|---|
| 204 | 정화해 올렸다 | `assetId` | 지움 | 에셋 |
| 422 | 정화할 수 없는 SVG 다 | `svg-rejected` | 지움 | 지움 |
| 503 | 앞의 SVG 를 정화하느라 차례가 오지 않았다. 1초 뒤 다시 부른다 | 5분이 지나면 `svg-sanitizer-busy` | 남김 | 지움 |
| 30초 안에 답이 없음, 502, 그 밖 | 작업자나 Blob 의 잘못이다 | `svg-sanitize-failed` | 지움 | 지움 |

- **30초는 SVG 하나의 제한이다.** 작업자는 한 인스턴스에서 한 번에 하나만 정화하므로, 등록은 SVG 를 하나씩 차례로 보낸다. 함께 보내면 뒤의 것이 앞의 것을 기다리다 시간을 다 쓴다. 다른 작가의 SVG 나 가져오기가 먼저 돌고 있으면 작업자는 3초만 기다리고 503 으로 답한다. 다시 부르면 30초를 새로 센다.
- **등록 한 번이 정화에 쓰는 시간은 5분까지다.** 넘으면 남은 SVG 는 `svg-sanitizer-busy` 이고, 원본이 남아 같은 `fileId` 로 다시 부르면 된다. 정화본을 예약할 저장 공간이 없으면 `file-quota-exceeded` 이고 이때도 원본을 남긴다. 예약은 한 번에 하므로 함께 올린 SVG 가 모두 같은 답을 받는다. 쓰지 못한 정화본의 사용량은 다른 파일과 같이 올리기 주소가 죽고 1시간 뒤에 돌아온다(§5.3).
- **잰 값**(2026-12-27, 개발 배포, 한 번). 작은 SVG 는 작업자에게 맡겨 답을 받기까지 하나에 1.4초쯤이고, 10개를 등록하는 데 17.7초 걸렸다. 2026-12-28 에는 큰 가져오기 둘이 도는 동안 15.9초였다. 50개가 모두 SVG 면 80초쯤일 것이다(계산값). §11.1 의 가장 오래 걸리는 입력은 답을 받기까지 약 22초였다. 같은 날 큰 가져오기와 겹쳤을 때는 27.4초였다. `packages/backend/scripts/verify-live.ts svg` 로 다시 잰다.
- **겹친 등록 가운데 하나가 먼저 실패하면** 원본을 지우므로 나머지도 실패한다. 다시 올려야 한다. 성공한 것이 먼저면 모두 그 에셋을 받는다.
- 그래서 `assets` 행이 있으면 언제나 확인을 마친 파일이다. 확인 중인 상태를 따로 두지 않는다.
- 이미 등록된 `fileId` 로 다시 부르면 만들어 둔 에셋 id 를 돌려준다. `uploadFileId` 로 찾으므로 원본 행이 없어진 SVG 도 같다.
- **폰트는 작가가 지운다.** 참조를 세지 않아 고아 정리 대상이 아니다. `assets.removeFont` 가 에셋 행을 지우고 파일을 1시간 뒤로 잡아 `deleting` 으로 바꾼다. 진행 중인 내보내기가 읽고 있을 수 있기 때문이다.

### 8.2 에셋 서빙

- 편집기와 미리보기는 서명된 Blob 주소(15분)로 에셋을 읽는다(§5.3).
- 에셋 출처는 `<store-id>.private.blob.vercel-storage.com` 이다. 편집기와 다른 사이트라 폴리글롯 파일이 편집기 출처에서 스크립트로 해석되지 않는다(ADR-0013). 응답 헤더는 Blob 이 정한다.
- 서명된 비공개 주소는 `X-Content-Type-Options: nosniff`, 스크립트를 막는 `Content-Security-Policy`, `Access-Control-Allow-Origin: *` 를 준다. 다른 출처의 `sandbox` iframe 에서 폰트와 이미지가 열리는 것까지 확인했다(ADR-0020 「실제 저장소에서 확인한 것」). 셋 가운데 하나라도 없어지면 파일을 내주는 Vercel 프로젝트를 따로 두고 헤더를 직접 붙인다. 헤더는 `packages/backend/scripts/verify-live.ts` 가 다시 확인한다. 서재는 표지를 `crossorigin="anonymous"` 로 열어 책의 색을 읽으므로 `Access-Control-Allow-Origin` 이 없으면 표지가 보이지 않는다(ADR-0028).
- 주소를 바로 열면 `Content-Disposition: attachment` 때문에 화면에 뜨지 않고 내려받는다. `<img>` 와 `@font-face` 에는 영향이 없다.
- `Cross-Origin-Resource-Policy` 는 오지 않는다. 편집기나 미리보기에 `Cross-Origin-Embedder-Policy: require-corp` 를 붙이면 `<img>` 에 `crossorigin` 이 있어야 한다.
- 파일의 형식은 Blob 이 경로의 확장자로 정한다. 올리는 쪽이 `Content-Type` 을 다르게 말해도 바뀌지 않는다. 바이트가 그 형식인지는 등록할 때 우리가 본다(§8.1).
- 이미지 50개의 주소를 받는 데 1초쯤 걸린다. 그 대부분은 주소마다 Blob 에 서명 재료를 묻는 시간이다.
- 편집기와 미리보기 CSP 의 `img-src` 에는 이 저장소의 출처 하나만 적는다. 미리보기가 폰트를 쓰게 되면(§14 D21) `font-src` 에도 같은 것을 적는다. `*.blob.vercel-storage.com` 으로 넓히지 않는다.
- 내려받는 파일 이름은 경로에서 나와 책 제목이 아니다. 제목을 경로에 넣지 않는다. 주소와 로그에 원고 정보가 남기 때문이다. 화면이 서명 주소의 내용을 `fetch` 로 읽어 `<a download>` 로 이름을 붙인다. `Access-Control-Allow-Origin: *` 가 있어 된다. 실패하면 주소를 바로 연다(`docs/SCREENS.md` §13.2).
- `assets.list` 가 책의 본문 이미지를 나열한다. `by_project_and_kind` 인덱스로 쪽을 나눠 최근 것부터 `{ assetId, contentType, orphanedAt? }` 을 준다. `orphanedAt` 이 없으면 쓰이고 있는 이미지다. 표지와 폰트는 주지 않는다(`docs/SCREENS.md` §14).

---

## 9. 저장: 자동 저장과 버전 기록

### 9.1 저장 수명주기

```text
ProseMirror 변경 → 로컬 대기 문서 → 디바운스 800 ms 또는 보내지 않은 첫 변경 후 8 s 마감
                                          ↓
                       chapter.save({ chapterId, doc, baseVersion })
                                          ↓ mutation 하나
                       getOwned(chapter)
                       현재 버전(supersededAt 없음)을 읽음
                       현재 version ≠ baseVersion → { stale: true, version } 반환
                       validateShape, validateReferences
                       chapterBodies INSERT(doc)
                       현재 버전에 supersededAt 기록
                       chapterVersions INSERT(version+1, source='autosave', bodyId)
                       이미지 참조 색인 갱신, projectVersion +1
                                          ↓
                       상단 바 표시 「저장됨 · 2초 전」
```

챕터마다 따로 저장한다. 한 챕터의 실패가 다른 챕터를 막지 않는다. 메타데이터와 표지는 `project.save` 로 따로 저장한다.

편집기는 본문을 구독하지 않는다. 열 때 한 번 읽고 그 뒤에는 현재 버전 번호만 구독한다. 본문을 구독하면 저장할 때마다 방금 보낸 본문을 다시 받는다.

### 9.2 동시성과 복구 제안

- **낙관적 동시성**은 챕터마다 단조 증가하는 `chapterVersions.version` 으로 한다(ADR-0010). 클라이언트는 불러온 값을 보내고, 서버는 현재 값과 같을 때만 새 버전을 더한다. 다르면 쓰지 않고 오래된 저장이라고 답한다. 두 저장이 동시에 와도 mutation 트랜잭션이 하나만 통과시킨다. UI 는 서버의 글을 읽어 마지막으로 저장한 글과 같으면 번호만 맞춰 다시 저장한다. 다르면 자동 저장을 멈추고 파괴적이지 않은 배너를 띄운다. 「내 글로 저장」은 최신 버전 번호로 `chapters.saveManual` 을 부르고, 「내 글은 새 챕터로 두고 불러오기」는 `chapters.create` 에 본문(`doc`)과 초안 표시(`isDraft`)를 함께 주어 만든 뒤(그 본문은 `manual` 이라 지워지지 않는다) 서버의 본문을 불러온다(`docs/SCREENS.md` §9.5). 시각은 동시성 토큰으로 쓰지 않는다.
- **IndexedDB 복구 버퍼.** 대기 문서를 ProseMirror 트랜잭션(편집)마다 기반 `version` 과 함께 IndexedDB 에 비춘다. 기록은 작가, 챕터, 탭마다 하나이고 챕터 제목도 담는다. 서버가 같은 글을 받으면 지우고, 로그아웃하거나 30일이 지나도 지운다. 숨은 챕터를 다른 곳에서 지우거나 합쳐 편집기를 닫을 때도 저장하지 못한 글의 기록은 남긴다. 작가가 그 탭에서 스스로 지운 챕터의 기록은 지운다. 살아 있는 다른 탭의 기록은 Web Locks 로 가려 묻지 않는다. 챕터를 다시 열 때와 서재에서 남은 기록을 되살릴지 묻는다. 본문이 같아도 서버에 가지 못한 제목이 서버의 제목과 다르면 묻는다(문구는 `docs/SCREENS.md` §9.6). 판단은 순수 함수 `shouldOfferRestore({ localDoc, localVersion, localTs, serverDoc, serverVersion }) → boolean` 이 하며 아래 결정표가 그대로 테스트 케이스가 된다.

| localDoc | localVersion | serverDoc | serverVersion | 판단 |
|---|---|---|---|---|
| null | — | — | — | `false`(복원할 것 없음) |
| 있음 | 아무 값 | 로컬 문서와 `normalize` 한 결과가 같음 | 아무 값 | `false`(이미 저장된 글). 아래 어느 줄보다 먼저 본다. 탭을 닫을 때 저장은 되고 답만 잃으면 서버가 V+1 이고 글은 같다. 물으면 내 저장을 남의 저장으로 알리게 된다 |
| 있음 | null | 있음 | 아무 값 | `true`(한 번도 저장되지 않은 편집, 가장 강한 경우) |
| 있음 | V | 있음 | V | `false`(동기화됨, 저장 안 된 편집 없음) |
| 있음 | V | 있음 | V(값은 같지만 로컬 문서가 서버 문서와 다름) | `true`(마지막 저장 이후 저장 안 된 편집) |
| 있음 | V | 있음 | V+k(서버가 앞섬) | `true` + 다른 탭이나 기기에서 저장한 글도 있다는 알림. 복원은 `source='manual'` 버전을 새로 남기고, 밀려난 자동 저장도 같은 mutation 에서 이미지 참조를 주고 `manual` 로 바꾼다(`chapters.saveManual` 의 인자 `keepsReplaced`). 그러지 않으면 밀려난 글이 한 시간 뒤부터 지워질 수 있다(§9.4) |
| 있음 | V | 있음 | V−k(단조 증가에서는 불가능) | `true` + 구조화된 이상 로그. UX 는 V+k 와 같게 |
| 있음 | V | null(서버 행 없음) | — | `true` + 새 챕터로 되살릴지 묻는다. 프로젝트도 없으면 새 프로젝트로 되살릴지 묻는다 |

### 9.3 서버 측 문서 검사

클라이언트가 보낸 본문은 믿을 수 없다. 검사는 매 저장마다 돌고, 가져오기 3단계 출력에도 같은 검사기가 돌아 모든 경로가 모인다(§15 #19). 검사는 `chapter-codec` 을 순수하게 두려고 모양 검사와 참조 검사 두 단계로 나뉜다(ADR-0004). 용어집의 검증(epubcheck)과 다르다.

**A 단계, 모양 검사 — `packages/chapter` 의 `validateShape(value)`(순수).** `chapter.save`, `project.save`, 가져오기 3단계 출력에 돈다. 받은 글자는 `parseChapter(json)` 이 크기를 보고 푼 뒤 같은 검사를 한다. 통과하면 아는 키만 옮겨 새로 만든 문서를 돌려준다. **저장하는 것은 받은 글자가 아니라 이 문서다.** 거절하면 `ChapterError` 를 던진다. 코드와 노드의 자리(`content` 를 따라간 번호)만 있고 원고는 없다.

챕터의 새 버전을 쓰는 길은 `chapters.ts` 의 `insertVersion` 하나다. 자동 저장, 수동 저장, 새 챕터, 복원, 나누기, 합치기가 모두 여기서 `checkBody` 를 거친다. `checkBody` 는 `parseChapter` 를 부르고, `ChapterError` 를 같은 코드와 자리를 가진 구조화된 오류(`code`, `path`)로 바꾼다. 모양 검사의 상한과 규칙은 `packages/chapter` 에만 있다. 백엔드는 검사를 통과한 문서에서 단어 수와 이미지의 `src` 만 센다.

약 1 MB 본문을 저장하거나 거절하는 데 드는 사용자 코드 시간은 로컬 Convex 백엔드에서 중앙값 15~86 ms 다(2026-12-26, 모양 아홉 가지). 한도는 DB 작업을 빼고 1초다([Limits](https://docs.convex.dev/production/state/limits)). 작은 노드로만 채운 본문이 느리다. 처음 잰 216번 가운데 한 번은 1초를 넘어 끊겼다. 컴퓨터가 매우 바쁠 때였고 앞뒤 몇 초의 다른 호출도 느렸다. 부하가 줄어든 뒤 느린 모양 셋을 255번 다시 쟀을 때 가장 긴 것이 128 ms 였다. 끊긴 저장은 아무것도 쓰지 않는다.

- **스키마 집행** — §5.4 밖의 노드·마크 타입, 속성, 자식을 거절한다. 모르는 타입이 조용히 왕복하지 않는다.
- **속성 허용 목록(모양만)** — `link.href` 는 `^(https?:|mailto:)`(대소문자 무시)여야 한다. `javascript:`, `data:` 등은 거절. `image.src` 는 비어 있지 않은 문자열이어야 한다(실제 에셋인지는 B 단계).
- **상한** — 직렬화 JSON ≤ UTF-8 1 000 000바이트, 중첩 깊이 ≤ 32, 텍스트 합계 ≤ 250 000자. 깊이는 `doc` 을 1 로 세고 텍스트 노드까지 센다. 글자는 텍스트 노드의 코드 포인트만 센다. `alt` 와 루비의 읽기는 바이트로만 걸린다. 넘으면 거절하고 UI 가 챕터를 나누라고 안내. 깊이를 먼저 보고 내려가므로 괄호로만 채운 본문도 호출 스택을 넘기지 않는다.
- **프로토타입 오염 방어(구체 계약)** — 이름이 `__proto__`, `constructor`, `prototype` 인 키를 값 타입, 컨테이너가 배열인지 객체인지와 상관없이 모든 깊이에서 무조건 제거한다. 출력 객체는 `Object.create(null)` 뿌리라 오염된 `Object.prototype` 을 상속하지 않는다. 올바른 문서에 이 키를 넣으면 키만 빠지고 통과한다. 아래 넷은 키를 빼도 문서가 아니라서 거절해야 한다. 어느 쪽이든 `Object.prototype` 은 그대로여야 한다.
  - `{"attrs": {"__proto__": {"polluted": true}}}`
  - `{"content": [{"attrs": {"constructor": {"prototype": {"x": 1}}}}]}`
  - `[{"__proto__": [{"foo": 1}]}]`(배열 컨테이너)
  - `{"attrs": {"prototype": {"y": 2}}}`(평범한 객체의 문자열 키 prototype)
- **유니코드** — 짝이 없는 서로게이트가 든 문자열은 거절한다. Convex 가 저장하지 못한다. XML 1.0 이 받지 않는 제어 문자(`U+000B` 등)는 거절하지 않고 뺀다. EPUB 에 적을 방법이 없고, 다른 프로그램에서 붙여 넣은 글에 섞여 들어와도 작가 눈에 보이지 않아 저장이 막힌 까닭을 알 수 없다. 글자가 남지 않은 텍스트 노드도 없앤다.
- **루비·각주 무결성** — `footnote` 마크 id 는 같은 문서의 `footnote_block` 을 가리켜야 한다. 고아 참조와 같은 id 를 가진 두 블록은 거절. 루비의 읽기는 비어 있을 수 없다.

**B 단계, 참조 검사 — `chapter-ops.validateReferences(doc, projectId)`(DB 조회).** `validateShape` 뒤에 돈다.

- 모든 `image.src` 를 `normalizeId` 로 `assets` 의 id 인지 확인하고, 같은 프로젝트의 `image` 나 `cover` 인지 대조한다. 고아 참조는 거절.
- 서로 다른 이미지는 본문 하나에 500장까지다. 앞 본문의 500장을 다른 500장으로 바꾸는 수동 저장이 조회 약 2 000번이고(2026-12-26 로컬 Convex 백엔드에서 잰 값) 쓰기는 많아야 약 2 500줄이다(계산값). 트랜잭션 한도는 조회 4 096번, 쓰기 16 000줄이다([Limits](https://docs.convex.dev/production/state/limits)). 가져오기가 챕터 여러 개를 한 mutation 에 쓸 때는 챕터마다 센 이미지의 합이 500장까지다(§7.2).
- 가져오기에서는 에셋을 먼저 등록하고 챕터를 쓰는 `jobMutation` 안에서 돈다(§7.2).
- `chapter.save` 에서는 저장 mutation 안에서 쓰기 전에 돈다. 실패하면 아무것도 쓰지 않고 고아 참조 목록을 구조화된 오류(`image-not-found`, `ids`)로 돌려준다. 오류는 로그에 남을 수 있어 `src` 마다 앞 64자까지만 담는다. 남의 것, 다른 프로젝트의 것, 없는 것을 구별하지 않는다.

**복원한 본문.** 현재로 복원과 새 챕터로 복원은 옛 본문을 지금 버전으로 옮긴 뒤(§5.5) 두 단계를 모두 돈다. 다만 이미지가 이미 지워졌으면 거절하지 않는다. 거절하면 글까지 되살릴 수 없다. 그 이미지를 문단으로 바꾸어 캡션을 글로 남기고, 뺀 이미지의 수를 `omittedImages` 로 알린다. `autosave` 버전은 이미지 참조를 갖지 않으므로(§5.1) 이런 본문이 있을 수 있다. 모양 검사에 걸리는 본문은 거절하고 아무것도 쓰지 않는다.

Convex 에 저장하는 모든 본문은 두 단계를 통과한다. 모양 검사를 저장에 연결하기 전(Phase 1)에 저장한 본문은 `docSchemaVersion` 이 1 이어도 A 단계를 거치지 않았다.

### 9.4 단계별 보존

정리 작업이 한 시간에 한 번 집행한다(§5.7). 정책 수치는 `docs/REQUIREMENTS.md` §5.5 에 있다(최근 1시간 전부, 24시간은 시간당 하나, 7일은 하루 하나, `manual`·`import`·`pre-import-overwrite`·`pre-replace` 는 지우지 않음).

나이는 `savedAt` 이 아니라 `supersededAt` 부터 세고, 구간마다 가장 먼저 밀려난 버전을 남긴다(ADR-0023). 현재 버전은 언제나 남는다. 현재로 복원이 밀어낸 본문이 `autosave` 면 같은 mutation 이 `manual` 로 바꾸고 이미지 참조를 준다. 그대로 두면 한 시간 뒤부터 지워질 수 있어, 복원을 되돌리려는 작가가 마지막 글을 잃는다. 복원이 만든 버전도 `manual` 이다. 밀려난 지 1시간이 안 된 버전도 모두 남아 진행 중인 내보내기가 읽을 수 있다.

구간은 챕터마다 따로 세고, UTC 의 정각과 자정에서 끊는다. 지금부터 거꾸로 끊으면 경계가 돌 때마다 움직여 남긴 버전이 다음 정리에서 지워진다. 24시간과 7일의 경계에 걸친 구간은 그 단계에 드는 부분에서만 첫 버전을 고른다. 수동 저장은 언제나 남지만 구간의 하나로 치지 않는다. 구간의 첫 자동 저장은 챕터+출처+supersededAt 인덱스로 찾는다. 사이에 수동 저장이 얼마나 많아도 버전 하나에 한 행만 더 읽는다.

### 9.5 나누기와 합치기

둘 다 mutation 하나다. 본문, 기록, 이미지 참조, 목차, 챕터 순서가 함께 바뀌거나 아무것도 바뀌지 않는다. 본문을 가르고 잇는 규칙은 `packages/chapter` 의 `splitChapter` 와 `joinChapters` 에 있다.

- **나누기는 편집기가 나눠 보낸다.** `chapterOps.split({ chapterId, baseVersion, head, tail, title })` 이다. 너무 길어 저장할 수 없는 챕터는 서버에 없는 글이라 서버가 나눌 수 없다. 그런데 §9.3 은 그 챕터를 나누라고 안내한다. 서버는 `baseVersion` 이 현재와 같을 때만 쓰고, 두 본문을 저장할 때와 같이 검사한다.
- **합치기는 서버가 저장된 글로 한다.** `chapterOps.merge({ chapterId, into })` 이다. 늘 최신 글을 읽으므로 다른 탭의 저장을 덮지 않아 `baseVersion` 을 받지 않는다. 그사이 순서가 바뀌어 `into` 가 바로 앞이 아니면 `chapter-moved` 로 거절한다. 합친 챕터를 다른 탭에서 고치다 저장하지 못한 글은 이 기기의 기록에 남아 새 챕터로 되살릴지 묻는다(§9.2).
- **기록.** 밀려난 본문은 복원처럼 `manual` 로 남기고 메모를 단다. 합친 챕터의 마지막 글과 지워지지 않는 기록은 앞 챕터로 옮겨 그 챕터의 현재 번호 다음부터 번호를 매긴다. 나머지 자동 저장은 챕터를 지웠을 때처럼 정리한다(§5.7). 기록이 수천 개라 한 mutation 에 옮길 수 없으면 합치기가 실패하고 아무것도 바뀌지 않는다.
- **한도.** 두 챕터에 같은 이미지가 500장씩 있어도 로컬 Convex 백엔드에서 합치기가 0.23초, 양쪽에 500장이 남는 나누기가 0.19초에 끝났다(2027-01-02, 한 번씩).

### 9.6 지금 글과 견주기

브라우저가 `chapterOps.getVersionBody` 로 받은 두 본문을 견준다. 서버에는 새 함수가 없다. 코드는 `apps/editor/src/features/history/compare/` 에 있다.

1. **편다.** 인용과 목록을 벗겨 글이 든 블록(문단, 제목, 장면 전환, 이미지)의 한 줄로 편다. 감싸기만 한 글은 같은 글로 맞는다.
2. **문단을 맞춘다.** 글이 같은 문단을 `diff` 로 찾고, 남은 사이는 두 글자씩 자른 조각이 얼마나 겹치는지로 맞춘다. 한 문단이 이어진 여러 문단과 맞을 수 있어 나누고 합친 것을 안다. 견줄 짝이 25만 개를 넘으면 두 글에서 저마다 한 문단에만 있는 낱말을 닻으로 삼아 사이를 자른다. 닻이 없는 긴 사이는 글에서의 자리가 비슷한 것끼리만 본다.
3. **낱말로 견준다.** 짝이 된 문단만 `Intl.Segmenter` 로 잘라 견준다. 한국어는 띄어쓰기와 부호에서 잘려 조사가 붙은 어절이 한 낱말이다. 바뀐 낱말 사이에 우연히 남은 짧은 글은 함께 바뀐 것으로 묶는다. 문단의 종류와 정렬, 감싼 목록과 인용이 나뉘거나 합쳐진 것도 본다.
4. **다시 묶는다.** 지금 글의 틀에 지운 글을 끼운다. 마크 `change` 와 노드 `change_note` 는 화면에 그릴 때만 있고 저장하는 스키마(§5.4)에는 없다.

각주는 `id` 로 맞추고, 번호로 된 참조 표시는 번호가 달라도 `id` 가 같으면 같은 글이다. 잘라 붙여 `id` 만 바뀐 각주는 내용으로 찾는다.

견주기는 워커에서 하고, 결과는 프레임마다 200블록씩 나눠 그린다. 25만 자 챕터의 모든 문단을 고쳤을 때 계산은 약 0.5초, 화면이 멈춘 가장 긴 시간은 약 0.14초였다(2027-01-02, 개발용 맥의 chromium). 나눠 그리기 전에는 0.46초였다. 계산은 긴 문단을 많이 고칠수록 오래 걸린다. 무작위로 만든 25만 자에서 500자 문단 500개의 5% 를 고치면 약 1.2초, 2,500자 문단 100개를 모두 새로 쓰면 약 8초였다. 그동안에도 창은 움직이고, 스위치를 끄면 바로 복원할 수 있다.

### 9.7 책 전체에서 찾고 바꾸기

**찾기는 브라우저가 한다.** 작가가 「책 전체」를 고르면 `bookText.read` 로 현재 본문을 모두 받아 메모리에 두고, 글자를 칠 때는 거기서만 찾는다. 서버에서 찾으면 글자마다 책 전체(1 000화에 약 15 MB)를 다시 읽는다. Convex 의 전문 검색은 낱말의 앞부분으로 찾아 낱말 가운데의 말과 NFD 를 놓친다.

- 한 번에 200챕터나 200만 자쯤까지 읽는다. 조회 4 096번과 읽기 16 MiB 의 한도 안이다. 5 000자짜리 1 000화는 일곱 번쯤이다.
- 버전이 만들어진 순서(`by_project_and_superseded_at` 의 `_creationTime`)로 읽고 마지막 자리를 기억한다. 다음에는 그 뒤에 저장된 챕터만 온다. 구독하지 않고, 찾는 말을 적고 0.5초를 쉬거나 챕터를 옮기거나 챕터 목록이 바뀔 때 한 번 묻는다. 먼저 시작해 늦게 끝난 mutation 을 놓치지 않게 마지막 10초는 다시 읽는다.
- 본문은 12 ms 씩 나눠 찾는다. 열린 챕터는 편집기의 글에서 찾는다. 집필 화면을 떠나면 받은 본문을 버린다. 코드는 `features/writing/bookBodies.ts`, `features/writing/bookScan.ts`, `features/find/bookSearch.ts` 다.
- 책 전체의 통계(`docs/SCREENS.md` §9.9)도 같은 본문을 같은 방식으로 나눠 센다. 센 것은 본문의 객체에 달아 두므로 다시 열면 바뀐 챕터만 센다. 서버에 글자 수를 따로 저장하지 않는다. 5,000자짜리 1,000화를 받아 세는 데 약 1초, 화면이 멈춘 가장 긴 시간은 약 0.05초였다(2027-01-02, 개발용 맥의 chromium 과 로컬 백엔드).

**바꾸기는 챕터마다 mutation 하나다.** 한 mutation 으로 묶으면 큰 책이 쓰기 한도(16 MiB)를 넘고, 챕터 하나가 어긋나도 모두 취소된다. 브라우저가 바꾼 글을 만들어 `bookText.replace` 로 네 챕터씩 보낸다. 상한, 이미지 참조, 소유자 확인은 `chapters.save` 와 같은 길(`saveBody`)이다.

- 기준 버전은 작가가 목록에서 본 본문의 번호다. 서버가 앞섰으면 쓰지 않고 `stale` 을 주고, 화면이 그 챕터를 알린다. 바꾸는 동안 챕터를 열어도 글이 그대로면 바꾼다.
- 열린 챕터는 멈춰 두고 저장하지 못한 글을 먼저 보낸 뒤 바꾼다. 저장이 되면 원고의 글과 기준 버전을 함께 새것으로 바꾼다(`replaceBody`). 그래서 이어 쓴 글이 옛 글로 덮지 않는다.
- 밀려난 `autosave` 는 같은 mutation 이 `pre-replace` 로 바꾸고 이미지 참조를 준다. 정리 작업이 지우지 않는다. 밀려난 것이 `manual` 이나 `import` 면 이미 남으므로 그대로 둔다. 새 본문은 `autosave` 다.
- 결과의 「되돌리기」는 바꾼 직후의 버전을 기준으로 `chapters.save` 를 부른다. 그 뒤에 저장된 글이 있으면 덮지 않는다.
- 이 값을 모르는 옛 화면의 버전 기록은 라벨만 비어 보이고 나머지는 그대로 된다.

---

## 10. 내보내기 흐름

### 10.1 비동기 파이프라인(가져오기와 같은 모양)

```text
브라우저                        Convex                                    Vercel 작업자
────────                        ──────                                    ─────────────
1. 옵션 선택(includeDrafts, validate)
2. exports.begin(projectId, options) → 멱등·밀어내기 판단(§10.3), 하루 한도 확인
                                exports 행에 projectVersion, exportParts 에 그 순간의 책 기록
                                마감 함수와 작업자 호출 예약    →          202 로 답하고 이어서 처리
3. exports.list(projectId) 구독 ← status 갱신                    ←          단계마다 jobMutation
4. done → exports.getDownloadUrl(exportId) + 검증 요약
```

`exports.begin` 은 만들 수 없는 책을 `missing-title`, `missing-language`, `no-chapters`(초안을 빼면 남는 챕터가 없을 때도), `export-too-large` 로 거절한다. 한도에 걸리면 `export-limit-reached` 다. 거절하면 하루 횟수에 세지 않고 진행 중인 내보내기도 그대로다. `exports.list` 는 진행 중인 것, 끝난 것 10개, 실패한 것 10개를 최근 것부터 주고 밀려난 것은 뺀다. 목록에는 오류와 경고의 수만 있고, 알린 문제는 `exports.get` 이 준다.

### 10.2 서버 단계

| # | 단계 | 모듈 | 메모 |
|---|---|---|---|
| 1 | **읽기** | `jobQuery` | 시작할 때 `exportParts` 에 적은 버전의 본문을 나눠 읽는다. 한 번에 약 4 MB 까지. |
| 2 | **챕터 직렬화** | `chapter-codec`(`node-xml-adapter`). 먼저 `chapter-migrations` 가 오래된 문서를 이전 | 미리보기와 같은 코드 경로. |
| 3 | **패키징** | `epub-build` | `container.xml`, OPF3(매니페스트, 스파인, Dublin Core), `nav.xhtml`(목차, 랜드마크) 합성. 이미지·폰트는 `jobAction` 이 준 읽기 주소로 Blob 에서 하나씩 흘려 읽는다. 초안 챕터는 옵션이 꺼져 있으면 스파인·목차에서 뺀다. |
| 4 | **압축** | `epub-zip` | `mimetype` 이 첫 항목, STORED(무압축, extra field 없음), 나머지는 DEFLATE. |
| 5 | **검증** | `epub-validate` | 결과물의 sha256 으로 `validationResults` 캐시 조회(작업자만 볼 수 있고 작가는 자기 내보내기로만 결과를 본다). 없으면 프로젝트별·작가별 하루 상한 안에서 epubcheck 실행. 상한에 걸리면 `'skipped-rate-limited'`, 옵션이 꺼져 있으면 `'skipped-by-user'`, 러너가 죽거나 시간을 넘기면 한 번 더 시도한 뒤 `'failed-to-run'`. 러너는 `@epub/epub-validate/sandbox` 의 `validateInSandbox` 다. 실행 실패를 이슈와 구별되는 결과로 주고, `.epub` 스트림을 열거나 읽다 난 오류만 던진다. 스트림은 여는 함수로 받아 보낼 준비가 끝난 뒤에 연다. 응답한 뒤 Sandbox 를 멈추는 일은 `waitUntil` 로 맡긴다. 스냅샷 id 는 환경 변수 `EPUBCHECK_SNAPSHOT_ID` 에 있다. 어느 경우든 내보내기는 끝난다. |
| 6 | **저장** | `jobMutation` | `jobAction` 에서 결과물 크기만큼의 올리기 주소를 받아 PUT 한 번으로 Blob 에 올린다. 크기에 상관없이 나눠 올리지 않는다(ADR-0020). `jobAction` 이 `head()` 로 확인한 뒤 mutation 하나가 밀려났는지 확인하고, 파일을 `stored` 로 바꾸고, `assets` 행을 만들고, `status='done'` 으로 바꾼다. |

**작업자가 부르는 함수**(`exportJob.ts`). 모두 `{ jobId, token }` 을 함께 보낸다. 어느 답이든 `{ ended: true }` 면 멈춘다. 나머지 답은 `{ ended: false, value }` 의 `value` 다.

| 순서 | 함수 | 더 보내는 인자 | `value` |
|---|---|---|---|
| 1 | mutation `jobs.claim` | 없음 | `null`. 이 답을 받은 쪽만 일한다 |
| 2 | query `exportJob.readBook` | 없음 | `{ projectId, modifiedAt, title, language, metadata, style?, coverAssetId, fontAssetIds, toc }`. `coverAssetId` 와 `toc` 는 `null` 일 수 있고 `style` 은 저장한 책에만 있다 |
| 3 | query `exportJob.readChapters` | `{ from }` | `{ chapters: { title, doc, docSchemaVersion }[], next }` |
| 4 | action `exportJob.getAssetUrls` | `{ assetIds }`, 100개까지 | `{ assetId, mediaType, url }[]`. 받은 순서대로다 |
| 5 | mutation `exportJob.startValidation` | `{ sha256 }` | `{ isNeeded }` |
| 6 | mutation `exportJob.saveValidation` | `{ issues, omittedIssues }` | `null`. `isNeeded` 이고 epubcheck 가 답했을 때만 부른다 |
| 7 | action `exportJob.requestUpload` | `{ byteSize }` | `{ fileId, uploadUrl }` |
| 8 | action `exportJob.finish` | `{ fileId }` | `null` |
| 실패 | mutation `exportJob.fail` | `{ error }` | `null` |

- **2.** `modifiedAt` 은 책을 마지막으로 고친 시각이고 `dcterms:modified` 에 쓴다. 시작한 시각을 쓰면 고치지 않은 책도 해시가 달라져 검증 캐시가 맞지 않는다. 다운로드 시각이나 지금 시각도 파일에 넣지 않는다. `projectId` 는 `bookIdentifier` 에 쓴다. `toc` 는 초안을 뺀 번호가 이미 맞춰져 있어 `nestToc` 에 넘기면 된다. `null` 이면 `Book.toc` 를 넘기지 않는다.
- **3.** `from` 은 0 에서 시작해 받은 `next` 를 넘기고, `null` 이면 끝이다. 초안은 옵션대로 이미 빠져 있다. 한 번에 본문 약 4 MB(많아야 8 MB), 챕터 500개까지다. 초안만 이어진 자리에서는 `chapters` 가 비어도 `next` 가 있다. `doc` 은 JSON 글자이고 `docSchemaVersion` 은 `migrateChapter` 에 넘긴다.
- **4.** 본문의 `image.src`, `coverAssetId`, `fontAssetIds` 를 되풀이 없이 모아 보낸다. 주소는 작업 마감까지 듣는다. 시작한 뒤에 지운 폰트도 읽을 수 있다. 하나라도 없으면 묶음 전체가 `not-found` 예외다. 그때는 `asset-unavailable` 로 끝낸다.
- **5.** 검증을 끈 내보내기도 부른다. `sha256` 은 결과물 전체의 해시다. 이 mutation 이 상태를 `validating` 으로 바꾸고, 캐시와 하루 한도를 보고, 건너뛴 이유를 적는다. 다시 불러도 한도에서 한 번만 센다. epubcheck 를 한 번 더 돌리는 것도 세지 않는다.
- **6.** `validateInSandbox` 가 준 `issues` 와 `omittedIssues` 를 그대로 보낸다. 심각한 것부터 500개까지라 인자의 한도(배열 8 192개, 16 MiB)에 든다. 두 번 돌려도 epubcheck 가 답하지 않았으면 부르지 않고 8번으로 간다. 그러면 `failed-to-run` 으로 적힌다.
- **7.** 5번 전이나 5·6번과 함께 해도 된다. `byteSize` 는 정확한 크기다. PUT 의 `Content-Type` 은 `application/epub+zip` 이다. 작가의 저장 한도를 넘으면 `file-quota-exceeded` 예외다. 부를 때마다 용량을 새로 잡고, 쓰지 않은 것은 마감 1시간 뒤부터 돌아온다. 답을 잃어 다시 부르면 한도가 빠듯한 작가에게는 이 예외가 날 수 있다.
- **8.** 5번과 올리기가 모두 끝난 뒤에 부른다. 올라온 크기가 7번과 다르면 `file-size-mismatch`, 파일이 없으면 `file-not-uploaded`, 5번을 부르지 않았으면 `validation-not-started` 예외다. 답을 잃어 다시 부르면 `ended` 가 온다.
- **마감이 지나면** mutation 과 action 이 `job-deadline-exceeded` 예외를 던진다. `ended` 처럼 멈춘다. `fail` 도 같은 예외라 부르지 않는다. Convex 가 스스로 실패로 끝낸다.
- **실패.** `error` 는 `BuildError` 의 여섯 코드, `OpfError` 의 `missing-title` 과 `missing-language`, 그리고 `asset-unavailable`(에셋을 읽지 못함), `file-quota-exceeded`, `worker-failed`(그 밖) 가운데 하나다. 다른 값은 `invalid-job-arguments` 로 거절한다. 작가가 `exports.get` 으로 이 코드를 본다. 부르지 않으면 마감에 `deadline-exceeded` 로 끝난다.

**작업자의 처리**(`apps/worker/src/export.ts`)

- **임시 파일 하나.** 결과물을 `/tmp` 에 쓰면서 sha256 과 크기를 센다. 해시와 크기를 알아야 검증과 올리기를 시작할 수 있고, 둘이 같은 바이트를 따로 읽는다. 메모리에 두지 않는 까닭은 한 함수가 여러 작업을 함께 돌려, 메모리가 모자라면 남의 작업까지 죽기 때문이다. Vercel 의 `/tmp` 는 500 MB 다(§14 D22).
- **올리기와 검증은 함께 한다.** 둘 다 끝나야 `finish` 를 부른다. 한쪽이 실패하거나 밀려났다는 답을 들으면 다른 쪽도 신호로 멈추고, 둘 다 멈춘 뒤에 끝낸다. 올릴 주소는 그 전에 받는다. 저장 한도를 넘는 책이 하루 검증 횟수를 쓰지 않는다.
- **시간 제한.** 에셋 하나를 다 읽는 데 30초다. 넘거나 Blob 이 거절하거나 에셋이 없으면 `asset-unavailable` 이다. 검증은 90초와 마무리 20초가 남았을 때만 시작한다. 남지 않았으면 `failed-to-run` 으로 끝낸다. 검증 결과를 적다가 연결이 끊겨도 같다. 검증 때문에 다 만든 책을 잃지 않는다.
- **에셋의 순서**는 표지, 본문에 보이는 순서, 폰트다. 본문에도 표지에도 없는 이미지는 담지 않는다.
- **잰 값, 실제 배포**(2026-12-27, `epub-worker-dev` 와 개발 Convex, 한 번씩). 본문이 19 MB 인 1 000챕터 책은 작업자에서 22.8초 걸렸다. 읽기 5.0초, 만들기 1.1초, 검증 14.1초, 끝내기 1.0초이고 올리기 3.8초는 검증과 겹친다. 30초 예산에 약 7초가 남는다. 누른 때부터 화면이 완료를 볼 때까지는 23.9초다. 이미지, 표지, 루비, 각주, 폰트, 중첩 목차가 든 30챕터 책은 15.0초이고, 고치지 않고 다시 내보내면 검증 캐시를 써 4.5초다. 2026-12-28 에 잰 1 000챕터와 이미지 500장(51 MB)인 책은 51.9초다. 읽기 11.6초, 만들기 21.6초, 올리기 15.3초, 검증 15.9초, 끝내기 1.5초이고 최대 메모리는 485 MB 이하다. **이미지가 많은 책은 30초 예산을 넘는다**(§14 D24).
- **잰 값, 메모리**(2026-12-27, Apple silicon, Node 26, 작업자만 별도 프로세스, Convex 와 Blob 은 가짜, epubcheck 제외). 최대 RSS 는 1 000챕터 책이 395~460 MB(3번), 1 MB 이미지 150장과 100챕터인 책이 245~250 MB(2번), 1.1 MB 이미지 400장과 1 000챕터인 444 MB 책이 410 MB(1번)다. 이미지가 늘어도 메모리는 따라 늘지 않고 2 GB 안이다.

**`epub-build` 의 규칙**(`packages/epub` 의 `buildEpub`)

- **만들 수 없는 책은 첫 바이트를 주기 전에 거절한다.** 본문이 가리키는 이미지, 표지, 목차가 가리키는 챕터가 책에 없거나, 챕터가 없거나, 언어가 태그가 아니거나, 편집기가 받지 않는 형식의 에셋이 있으면 `BuildError`, 제목이나 언어가 비었으면 `OpfError` 다. 이미지가 없으면 챕터 번호도 준다. 에셋을 읽다 난 오류는 스트림에서 나온다. 작업자는 그때까지 받은 바이트를 버린다.
- **시간 제한은 에셋을 여는 쪽(작업자)이 건다.** 멈춘 연결을 끊을 수 있는 곳은 `BookAsset.data` 를 만든 쪽뿐이다. `epub-build` 와 `epub-zip` 에는 제한이 없다.
- **목차.** `Book.toc` 의 순서와 중첩을 그대로 쓰고, 없으면 챕터 제목으로 만든다. 하위 항목이 없는 묶는 제목은 뺀다. `nav-reader` 처럼 100단계까지만 받는다. 초안 챕터를 뺀 뒤 번호를 맞추는 일은 부르는 쪽이 `toFlatToc` 로 한다(§5.1). 순서가 스파인과 다르면 epubcheck 가 NAV-011 경고를 낸다. 정한 사람의 순서이므로 고치지 않고 `KNOWN_WARNINGS.md` 에 적었다.
- **표지.** 표지가 있으면 이미지 하나만 든 표지 페이지를 스파인 맨 앞에 두고 랜드마크의 `cover` 로 가리킨다. 다시 가져올 때 랜드마크나 guide 의 `cover` 가 가리키고 표지 이미지 하나 말고 글자가 없는 스파인 문서는 챕터가 아니다. 책 제목은 이 페이지에서 이미지의 `alt` 와 `<title>` 에만 있다.
- **고쳐 쓰는 것.** 제목, 메타데이터, 목차에서 XML 이 받지 않는 제어 문자를 뺀다(§9.3 과 같은 규칙). 짝이 없는 서로게이트는 저장할 때 거절하지만 여기서는 함께 뺀다. 언어 태그의 `_` 는 `-` 로 바꾼다(`ko_KR` 은 RSC-005 오류다).
- **책 스타일**은 `@epub/epub/book-style` 의 `bookStyleCss(Book.style ?? BASIC_STYLE)` 이 CSS 로 만든다. import 가 없어 브라우저의 미리보기와 Convex 도 같은 것을 쓴다(ADR-0004, ADR-0030). 서버는 `projects.save` 에서 `isBookStyle` 로 범위를 보고, 벗어나면 `invalid-arguments` 로 거절한다.
- **폰트**는 매니페스트에 넣어 파일을 보존하지만 스타일이 가리키지 않는다(§14 D21).
- **잰 값**(2026-12-26, Apple silicon, Node 26, 별도 프로세스). 챕터 100개와 1 MB 이미지 150장인 책의 최대 RSS 는 136~152 MB(3번)이고 이미지가 없으면 100 MB 다. 한 화에 80문단, 본문 JSON 이 모두 17.8M 글자인 1 000 챕터 책은 만드는 데 0.83~1.01초(8번), 최대 RSS 약 250 MB, epubcheck 3.2~3.4초(3번)다. 챕터를 XHTML 로 쓰는 데는 0.2초가 안 들고 나머지는 압축해 파일로 쓰는 시간이다. Sandbox 의 검증 15.8초(ADR-0025)를 더해도 30초 예산에 약 13초가 남는다. 본문 읽기와 올리기까지 더한 값은 위의 「작업자의 처리」에 있다.

### 10.3 동시성과 멱등성

ADR-0011 의 요약.

- **같은 요청의 기준**은 `(projectId, baseProjectVersion, options)` 다. `projectVersion` 은 챕터·메타데이터·책 스타일 저장마다 오른다(챕터의 `version` 과 별개).
- **스냅샷.** `exports.begin` 이 한 트랜잭션에서 챕터 순서, 제목, 초안 표시, 현재 버전 id, 목차, 폰트를 적는다. 버전의 본문은 불변이라 도중에 저장해도 결과물에 영향이 없다. 메타데이터, 책 스타일, 표지는 같은 순간의 값을 함께 적는다. 폰트는 에셋이 바로 지워지므로 파일의 id 까지 적는다.
- **스냅샷의 크기.** 4 MB, 챕터 8 192개, 폰트 1 000개까지다. 넘으면 `export-too-large` 다. 트랜잭션 하나는 16 MiB 까지 쓰지만 무료 배포는 전체가 1초에 4 MiB 까지 쓴다. 2026-12-27 로컬 Convex 백엔드에서 제목이 모두 300자인 8 192챕터 책을 그대로 적자 시작은 됐지만(약 11 MB) 바로 뒤에 작업자를 부르는 action 이 `Too many writes per second` 로 죽었다. 그때는 다시 부르지 않아(지금은 §7.1 처럼 다시 부른다) 작업이 마감까지 멈춰 있었고 그동안 다른 작가의 저장도 거절됐다. 제목이 모두 60자인 8 192챕터 책과 목차는 시작했고, 책 정보를 읽는 데 0.1초, 본문을 17번에 나눠 읽는 데 2.0초 걸렸다. 한 화 24 KB 인 1 000챕터 책의 본문 24 MB 는 7번에 1.3초다. 수동 저장의 메모가 길고 그런 챕터가 수천 개여도 같은 오류로 거절한다.
- **프로젝트당 진행 중 하나.** 진행 중일 때 두 번째 `exports.begin` 이 오면
  - 같은 버전과 같은 옵션 → 기존 id 반환(새 작업 없음). 하루 횟수에 세지 않는다. 끝난 내보내기는 같은 버전이어도 다시 만든다. 파일이 지워졌거나 검증을 다시 하려는 것일 수 있다.
  - 다른 버전 또는 다른 옵션 → 같은 mutation 에서 앞의 것을 `'superseded'` 로 바꾸고 `supplantedBy` 에 새 id 를 적고 새 내보내기를 시작한다.
- **밀려났을 때 작업자 동작.** 밀려난 작업의 `jobQuery`·`jobMutation` 은 예외 대신 밀려났다고 답하고 작업자는 멈춘다. `assets` 행은 만들어지지 않는다. 이미 올린 파일은 `reserved` 로 남아 버려진 업로드로 정리된다(§5.7). 그래서 밀려난 내보내기에는 `assetId` 가 없다.
- **클라이언트 계약.** 밀려난 내보내기를 보던 화면은 그것을 밀어낸 내보내기로 **자동으로 옮겨** 간다. 편집기는 `exports.list` 의 맨 앞을 본다. 밀려난 것은 목록에 없고, 밀어낸 것이 언제나 더 새것이다. `exports.get` 만 구독하는 쪽은 `supplantedBy` 를 따라간다. 작가에게는 두 번째 클릭이 첫 번째를 흡수한 하나의 진행으로 보인다.
- **휴지통.** 책을 휴지통에 넣으면 진행 중인 내보내기는 `project-trashed` 로 실패한다. 작업자는 `ended` 를 듣고 멈추므로, 그대로 두면 되살린 책의 내보내기가 마감까지 멈춰 있고 같은 요청이 그것을 돌려받는다.
- **다운로드 주소.** 끝난 내보내기의 주소는 누를 때마다 새로 서명한다(15분). 끝나지 않았거나 파일을 지운 내보내기는 `export-file-gone` 이다.
- **최근 5개.** 내보내기를 끝내는 mutation 이 프로젝트의 여섯 번째부터 에셋을 지우고, 그 `exports` 행의 `assetId` 를 없애고, 파일을 15분 뒤에 지우기로 한다. 방금 내준 주소가 그때까지 듣는다. 올리기 주소가 만료되고 1시간이 지나지 않은 파일은 그때까지 미룬다(§5.3). 기록과 검증 결과는 남는다.
- **크기.** 내보낸 EPUB 에 따로 정한 상한은 없다. 작가의 총 저장 한도와 작업자의 메모리·실행 시간이 실제 한계다.

---

## 11. 보안 경계

| 위협 | 완화 |
|---|---|
| ZIP 폭탄·압축 해제 증폭 | 스트림 압축 해제. 압축 해제 합계 > 200 MB, 또는 1 MB 를 넘게 풀리는 항목의 압축률 > 100배, 또는 항목 > 10 000 이면 거절. 헤더에 적힌 크기가 아니라 실제로 나온 바이트로 세고, 적힌 크기나 CRC 와 다르면 거절한다. 여러 항목이 같은 바이트를 가리켜 압축된 크기의 합이 파일보다 크면 거절한다. 안에 든 ZIP 은 풀지 않는다. 폭탄은 테스트가 메모리에서 만든다. |
| 글 파일의 메모리 증폭 | XML 트리와 챕터 문서는 원본보다 수백 배 커질 수 있음. 글 파일 하나 3 MB, 본문 합계 1억 자를 넘으면 멈춤(`docs/REQUIREMENTS.md` §7.2). 상한까지 채운 책을 Node 26 의 힙을 1 GB 로 묶고 읽어 메모리 부족 없이 거절하는 것을 확인함(2026-12-26, 로컬) |
| ZIP 항목 경로 탈출 | 경로에 `..` 나 역슬래시가 있거나 절대 경로면 거절. 정규화한 경로가 겹쳐도 거절. 한글은 NFC 로 맞춰 견준다. |
| XXE·billion laughs·외부 엔티티 | 모든 XML 을 `xml-adapter` 로 파싱. 파서가 보기 전에 DOCTYPE 을 검사함. 내부 서브셋이 있거나 모르는 DTD 를 가리키면 예외, `<!DOCTYPE html>` 과 XHTML·SVG·NCX·OEB 의 공개 DTD 는 읽지 않고 버림(ADR-0026). 어느 경우에도 요청하지 않는 것을 로컬 서버로 테스트함. |
| SVG 를 통한 XSS | 저장 전 모든 SVG 를 DOMPurify `USE_PROFILES: { svg: true, svgFilters: true }` 를 바탕으로 정화(아래 「SVG 정화」). 편집기 업로드는 작업자가 정화하고 정화본만 에셋이 됨(§8.1). 래스터화는 편집증 모드용 선택지. |
| 미리보기 iframe XSS | 미리보기는 다른 사이트인 별도 Vercel 프로젝트. iframe 은 `sandbox="allow-scripts"` 이고 `allow-same-origin` 이 없어 출처가 `null` 이다. 도는 스크립트는 우리 파일 하나뿐이고(`script-src 'self'`) 요청을 보낼 수 없다(`connect-src 'none'`). 편집기의 세션 토큰은 편집기 출처에 있어 미리보기에서 읽을 수 없음. CSP 는 ADR-0013 참고. `img-src` 는 이 배포의 에셋 출처 하나로 좁혀(§8.2) `validateShape` 를 우회한 문서의 추적 픽셀도 막음. |
| 미리보기가 다른 사이트로 옮겨 가 원고를 받음 | 편집기의 `frame-src` 가 미리보기 출처 하나만 허용하고, 프레임의 스크립트가 링크를 막고 본문의 `<meta>` 를 뺌. 주소는 우리 프로젝트에 배정된 것을 확인하고 적음. 막지 않으면 옮겨 간 사이트가 다음 원고를 받는 것을 확인함(ADR-0013). |
| 편집기 출처의 XSS | 토큰이 `localStorage` 에 있어 편집기에서 도는 스크립트는 세션을 읽는다. 편집기의 `script-src` 는 우리 파일과 셸 스크립트의 해시만, `connect-src` 는 Convex 와 Blob 만 허용한다. 지시어 전체는 ADR-0027 에 있다. 원고는 TipTap 의 스키마를 거쳐서만 화면에 들어간다. |
| 매니페스트 원격 URL(SSRF) | 가져오기 2단계에서 거절. 서버는 외부 URL 을 가져오지 않음. |
| DRM 우회 시도 | 난독화가 아닌 알고리즘의 `encryption.xml` 은 거절. DRM 을 파헤치거나(우회 시도) 떼지 않음(ADR-0016). |
| 다중 테넌트 격리 | 모든 공개 함수가 소유자 래퍼와 `getOwned` 를 거침(§5.2, ADR-0019). 데이터베이스가 대신 막아 주지 않으므로 감사 테스트와 함수별 거부 테스트가 필수(§12.1). |
| 파일 권한 | 저장소가 비공개라 서명 없는 주소로는 읽지 못함. 소유를 확인한 뒤 파일 하나의 15분 주소만 돌려줌. 15분 주소는 MVP 에서 bearer 토큰으로 받아들임(`docs/REQUIREMENTS.md` §6). |
| 파일 직접 업로드 | 올리기 주소가 경로, 형식, 크기, 만료, 덮어쓰기 금지를 묶고 Blob 이 집행함. 등록할 때 크기, ETag, 매직 바이트를 다시 확인함. 신고한 크기는 주소를 내줄 때부터 한도에 셈. 등록되지 않은 파일은 약 2시간 안에 정리(ADR-0020, ADR-0023). |
| Blob 자격 증명 유출 | 저장소 전체를 여는 토큰은 Convex 환경 변수에만 있음. 편집기와 작업자 Vercel 프로젝트는 저장소에 연결하지 않음. 부르는 곳은 `blob-store` 하나이고 감사 테스트가 지킴. 개발과 운영은 저장소가 다름. 교체 절차는 런북에 적음(ADR-0020). |
| 작업자 권한 | 작업마다 토큰 하나. 해시만 저장하고, 그 작업의 프로젝트에만 듣고, 마감이나 종료 뒤에는 아무것도 읽거나 쓰지 못함. 작업자 주소는 공유 비밀로 막음. 작업자는 배포 키도 Blob 연결도 없는 별도 Vercel 프로젝트이고, 파일은 작업마다 받은 서명 주소로만 읽고 씀(ADR-0021). 검증을 위해 자기 프로젝트의 Sandbox 를 만들고 열 수 있음(ADR-0025). |
| 서버 측 ProseMirror 문서 검사 | 매 저장과 가져오기의 챕터 저장에 `validateShape`, 그 뒤 `validateReferences`(§9.3). 노드·마크 허용 목록, `link.href` 스킴 허용 목록, `image.src` 는 같은 프로젝트 에셋의 id, 1 MB / 깊이 32 / 25만 자 / 이미지 500장 상한, 프로토타입 오염 안전 파싱. |
| 편집기 에셋 업로드 검사 | 매직 바이트 판별, 형식 허용 목록, 종류별 크기 상한, 래스터 50 MP 상한, SVG DOMPurify(§8.1). 편집기와 다른 사이트에서 서빙(§8.2). |
| epubcheck JVM 격리 | 러너는 데이터 자격 증명도 파일 주소도 없고 외부 네트워크를 끔. 작업자가 파일을 넣어 주고 이슈만 받음(ADR-0012). 검증마다 새 Vercel Sandbox 를 `deny-all` 로 만들고 버림. 작업자는 돌아온 이슈의 크기와 모양을 검사함(ADR-0025). |
| 계정 단위 남용 | 활성 프로젝트, 동시 가져오기, 하루 내보내기, 총 파일 바이트, 하루 epubcheck 실행에 작가 단위 상한(`docs/REQUIREMENTS.md` §7). epubcheck 는 프로젝트별·작가별 상한을 함께 걸어 프로젝트를 많이 만들어 우회할 수 없음. |
| ProseMirror JSON DoS | §9.3 의 상한과 프로토타입 키 제거. |
| 로그 주입·원고 개인정보 | 제목, 작가 이름, 파일 이름, 챕터 `doc` 을 로그와 오류 추적에 넣지 않는다. 로그는 정해진 이름, 숫자, id, 코드만 받고 작업 id 는 받을 때 글자를 제한한다(§13). |
| 공급망 | `epubcheck.jar`, `@rgrove/parse-xml`, `yauzl`, `yazl`, `DOMPurify`, `jsdom`, `css-tree`, `@vercel/blob`, `convex`, `@convex-dev/auth`, ProseMirror 패키지는 lockfile 로 고정. Renovate 는 보안 업데이트만 자동 머지, 메이저 업그레이드는 PR 리뷰. `epubcheck` 와 JRE 의 sha256 을 레포에 커밋하고, 받을 때와 돌리기 전, Sandbox 스냅샷을 만들 때 검증(ADR-0025). |

### 11.1 SVG 정화

`sanitizeSvg` 의 결과는 UTF-8 로 적은 XML 이고, 다시 정화해도 바이트까지 같다. jsdom 이 만든 문서는 이벤트 루프가 돌아야 메모리에서 풀리므로 비동기 함수이고, 파일마다 루프를 한 번 돌린다.

- **순서.** `xml-adapter` 로 읽고, SVG 이름공간 밖의 것을 뺀 뒤, jsdom 의 DOM 에서 DOMPurify 로 거른다. 그다음 주소와 `id` 와 CSS 를 정리하고 `xml-adapter` 로 쓴다. DOMPurify 는 `https:` 주소와 CSS 를 거르지 않아 뒤의 단계가 필요하다.
- **DOCTYPE** 은 다른 XML 과 같게 다룬다(ADR-0026). SVG 1.0 과 1.1 의 공개 DTD(potrace 가 적는 `SVG 20010904` 포함)는 버리고 읽는다. 내부 서브셋이 있으면 거절하므로, 자기 엔티티를 정의하는 옛 Illustrator 의 SVG 는 받지 못한다.
- **스크립트와 움직임.** `<script>`, 이벤트 속성, `<foreignObject>`, SMIL 요소를 모두 뺀다. 그림은 움직이기 전의 모습이 된다. `<foreignObject>` 로 적은 글은 사라지고, `<switch>` 에 다른 그림이 있으면 그것이 보인다.
- **주소.** 같은 파일 안의 `#id` 만 남긴다. `<image>` 에 바로 넣은 PNG, JPEG, GIF, WebP 는 앞의 바이트를 확인하고 남긴다. `<a>` 는 껍데기만 남긴다. 문서 안을 가리켜도 epubcheck 가 `RSC-011` 오류를 내고, 그림 속의 링크는 눌리지 않는다.
- **CSS.** `css-tree` 로 읽는다. 파일 밖을 가리키는 `url()` 은 `none` 이 되고, `fill` 과 `stroke` 는 뒤에 적은 색이 있으면 그 색이 된다. @규칙은 조건이 단순한 `@media`, `@supports`, `@keyframes` 만 남긴다. `@import`, `@font-face`, `@layer`, `@container` 와 겹쳐 적은 규칙(`&`), 브라우저는 읽어도 epubcheck 가 오류(`CSS-008`)로 보는 선택자와 선언, EPUB 이 금지한 `direction` 과 `unicode-bidi`(`CSS-001`)는 뺀다. 그래서 바로 넣은 글꼴은 다른 글꼴로 보인다. css-tree 가 쓴 글을 다시 읽으면 다르게 읽히는 일이 있어 바뀌지 않을 때까지 되풀이한다. css-tree 3.2.1 은 앞에서 읽은 글의 토큰이 남아 다음 글에서 영원히 도는 결함이 있어, 읽기 전에 그 자리를 비운다(`css.ts` 의 `clearTokens`).
- **문자열과 이름 속의 주소.** 문자열, 이스케이프로 적은 이름, 선택자, @규칙의 조건에 `url(` 이나 `https:`, `//`, `javascript:` 처럼 주소로 읽힐 글자가 있으면 값은 `none` 이 되고 규칙은 빠진다(`css.ts` 의 `ADDRESS_TEXT`). 선언의 이름이 `https` 이거나 `!important` 가 아닌 `!글자` 가 붙은 선언도 뺀다. 닫지 않은 따옴표는 뒤의 규칙을 통째로 문자열로 삼키므로, 문자열을 보지 않으면 삼킨 주소가 그대로 남는다. Chromium 151, Firefox 153, WebKit 26.5 는 문자열 속의 주소를 불러오지 않았다(2026-12-27). CSS 를 간단히 읽는 리더 앱이 다르게 읽을 수 있어 뺀다. 문자열 속의 `url(#a)` 는 가리키는 곳이 있어도 뺀다. `"x.svg"` 처럼 이름과 가릴 수 없는 상대 주소와, 탭 문자로 쪼갠 `"ht\9 tps:/…"` 같은 글자는 문자열에 남는다.
- **`id`.** 겹치면 첫 요소만 갖는다. XML 이름이 아니거나 ASCII 가 아니면 `id-1` 처럼 바꾸고 가리키는 곳도 함께 바꾼다. 이름 규칙을 어긴 `id` 는 `RSC-005`, 없는 곳을 가리키는 주소는 `RSC-012` 오류가 된다.
- **상한.** 정화 전과 뒤에 각각 10 MB, 깊이 256, `<` 와 `=` 를 더해 20만 개, 한 요소의 속성 256개, 속성값 10만 자(`d`, `points`, 바로 넣은 그림은 제외), 읽을 CSS 100만 자와 오류 1 000개, `<use>` 를 모두 펼친 요소 20만 개다.
- **최악의 입력.** 상한까지 채운 입력에서 가장 오래 걸린 것은 약 8초(깊이 250 안에 요소와 글을 번갈아 20만 개 놓은 1 MB)이고, 다른 일이 도는 컴퓨터에서는 11초였다. 메모리를 가장 많이 쓴 것은 프로세스 전체로 약 1.05 GB(요소와 글을 번갈아 놓은 것)였다. 2026-12-27 에 Apple Silicon 컴퓨터의 Node 24 에서 입력마다 새 프로세스로 쟀다. 1 MB 짜리 12개를 이어서 정화해도 2 GB 힙에서 약 1.4 GB 를 넘지 않았다. 그동안 이벤트 루프가 멈추므로 요청을 받는 프로세스에서 부르지 않는다.
- **작업자에서는 스레드 하나가 한 번에 하나씩 정화한다**(`apps/worker/src/svgSanitizer.ts`). 가져오기와 편집기 업로드가 함께 쓴다. 정화하는 동안 이벤트 루프가 멈추고 메모리를 1 GB 가까이 쓰는데, Vercel 은 한 인스턴스에 요청을 여럿 보내기 때문이다. 부른 순서대로 차례가 온다. 하나의 제한은 차례가 온 뒤 22초, 스레드의 힙은 1 000 MB 다. 넘으면 그 SVG 만 `timed-out` 이나 `crashed` 로 거절하고 스레드를 새로 띄운다. 스레드가 아예 뜨지 않으면 배포가 잘못된 것이라 거절하지 않고 예외를 던진다. 스레드에는 환경 변수를 주지 않는다.
- **작업자에 묶기.** jsdom 과 css-tree 는 실행할 때 옆의 파일을 `require` 로 찾아서 한 파일에 묶으면 실행되지 않는다. 스레드의 파일(`svgThread.mjs`) 옆에 `node_modules` 로 싣는다(`apps/worker/scripts/lib/bundle.ts`). 의존성까지 32개 패키지가 27 MB 이고, 압축한 함수는 4.96 MB 다. Vercel 의 상한은 250 MB 다([Limits](https://vercel.com/docs/functions/limitations)).
- **Vercel 에서 잰 값**(2026-12-27, `epub-worker-dev`, Node 24.24.0, 2 GB). 스레드를 띄워 첫 파일을 정화하는 데 0.9~1.3초, 그다음 작은 파일은 4~8 ms 다. 위의 최악의 입력은 15.6~17.3초로 Apple Silicon 보다 서너 배 느리고, 프로세스 전체가 최대 1.35 GB 를 썼다. 세 번 쟀다.
- **Node 옵션.** Vercel 은 `--no-experimental-require-module` 로 Node 를 띄운다. 스레드가 물려받으면 jsdom 이 `ERR_REQUIRE_ESM` 으로 뜨지 않는다. 그래서 스레드는 `execArgv` 를 비워 띄운다. 요청을 받는 파일에서 `svg-sanitize` 를 바로 부르지 않는다.
- **남은 틈.** `<image>` 에 바로 넣은 래스터의 화소 수는 보지 않는다. 겹친 `id` 를 CSS 의 `#id` 로 꾸민 그림은 뒤의 요소가 꾸밈을 잃는다. 겹쳐 쓴 `mask` 나 `pattern` 이 그리는 양을 늘리는 것은 막지 않는다.

---

## 12. 테스트 전략

### 12.1 층

| 층 | 도구 | 증명하는 것 |
|---|---|---|
| 순수 모듈(`epub-parse`, `epub-build`, `chapter-codec`, `chapter-migrations`) | Vitest + `fast-check`(속성) | 왕복 `normalize(parse(build(parse(buf)))) === normalize(parse(buf))`. `normalize()` 자체는 세 법칙으로 테스트. (1) 멱등 `normalize(normalize(x)) === normalize(x)`, (2) 의미 동치와 합동 `eq(a,b) ⇒ normalize(a) === normalize(b)`, (3) 보존 `eq(x, normalize(x))`. §5.4 스키마 위의 fast-check 생성기로 돌림. 법칙이 없으면 "왕복이 의미를 보존한다"는 말이 공허하다. 책의 왕복은 `fixtures/tests/` 가 모든 픽스처와 임의의 책으로 본다. 견주지 않는 것은 `fixtures/src/comparable.ts` 에 이유와 함께 있다. 에셋의 `id`(내보낼 때 파일 이름을 새로 짓는다. 대신 본문과 표지가 가리키는 에셋의 순서를 본다), 없는 목차와 챕터 제목을 늘어놓은 목차의 차이, `Book` 에 없는 식별자와 수정 시각이다. 왕복은 처음 읽을 때 잃은 것을 보지 못하므로, 챕터 수, 제목, 목차, 표지, 경고를 책마다 `fixtures/tests/roundtrip.test.ts` 에 적어 견준다. |
| 직렬화기 플랫폼 간 일치 | Vitest + jsdom + node | 같은 픽스처를 두 XML 어댑터와 `canonicalizeXHTML()` 에 돌려 바이트 일치. `canonicalizeXHTML()` 은 `(입력 XHTML, 기대 정규 XHTML)` 정답 쌍으로 따로 테스트(속성 순서, NFC 정규화, 자기 닫힘 형태, 엔티티 이스케이프). DOM 동치에서 `parse(canon(serialize(parse(x)))) ≡ parse(x)` 법칙. 정답 쌍이 없으면 두 어댑터가 똑같이 틀려도 통과한다. |
| 보안 회귀 | Vitest | ZIP 폭탄, 경로 탈출, XXE OPF, billion laughs OPF, DRM EPUB, 80 MB 를 넘는 파일이 각각 기대한 하드 실패를 냄. 악성 SVG 는 정화하면 그림만 남고, 그것이 든 책에 epubcheck 오류가 없음. 임의로 섞은 공격에 위험한 것이 남지 않고 다시 정화해도 같음을 `packages/svg-sanitize/tests/laws.test.ts` 가 봄. |
| Convex 함수 | Vitest + `convex-test` | 함수마다 행위자 `{owner, stranger, 로그인 안 함}` 을 돌린다. `stranger` 는 "없음"과 같은 오류, 로그인 안 함은 예외. 래퍼를 쓰지 않은 함수, 신원을 읽는 두 번째 파일, 매트릭스에 빠진 공개 함수가 있으면 실패. 맨 `query` 는 린트도 잡지만(ADR-0024) 래퍼 안에서 `getOwned` 를 빠뜨린 것은 이 매트릭스만 잡는다. `@vercel/blob` 을 부르는 두 번째 파일이 있어도 실패. 정리 작업은 가짜 시각으로 확인. |
| 파일 수명주기 | Vitest + `convex-test` + 가짜 `blob-store` | §5.3 의 「도중에 멈춘 경우」 다섯 줄을 하나씩 재현하고 정리 뒤 행과 파일이 모두 없음을 확인. 등록과 정리의 경합(어느 쪽이 먼저든 하나만 이김), 만료 전 지우기 금지, Blob 이 실패를 돌려줄 때의 재시도 간격, 한도가 예약부터 세어지고 지운 뒤 돌아옴. |
| 플랫폼 한도 | 실제 dev 배포 | `convex-test` 는 크기와 시간 한도를 집행하지 않는다([문서](https://docs.convex.dev/testing/convex-test)). 1 MB 본문 저장과 1 000 챕터 읽기는 실제 배포에서 확인한다. Blob 의 서명, 만료, 크기 상한, 덮어쓰기 금지, 응답 헤더도 개발용 저장소에서 확인한다. `packages/backend/scripts/verify-live.ts` 가 하고, 결과는 ADR-0020 「실제 저장소에서 확인한 것」에 있다. 가져오기와 내보내기는 `apps/worker/scripts/verify-jobs.ts` 가 본다. 픽스처와 실물 책의 왕복, 거절, 중복, 밀어내기, 다시 부르기, 마감, 큰 책이고, 결과는 ADR-0021 「실제 배포에서 확인한 것」에 있다. |
| 가져오기·내보내기 작업 | Vitest + `convex-test` + 작업자 함수 직접 호출 | 부분 실패 복구를 포함한 전체 파이프라인. 단계 전환은 모두 작업 행의 갱신이므로 그 행을 테스트 이음새로 쓴다. 두 탭 경합(두 번째 저장은 오래된 저장), 내보내기 밀어내기 경합(`supplantedBy` 사슬, 밀려난 쪽에 `assets` 행 없음), 저장 중 내보내기의 스냅샷, 마감을 넘긴 작업의 실패 처리, 끝난 작업 토큰 거부, 다섯 한도 각각의 바로 아래·바로 위, 실패한 가져오기가 프로젝트와 파일을 남기지 않음. |
| 종단 간 | Playwright(chromium + webkit) | (1) 빈 프로젝트 → 타이핑 → 내보내기가 Calibre 에서 열림. (2) 가져오기 → 편집 → 다시 내보내기 왕복. (3) 편집 중 탭 닫기(`context.close({force:true})`) → 다시 열기 → 복구 제안. Playwright 는 제안 배선만 보고 판단 로직은 `shouldOfferRestore` Vitest 단위 테스트가 본다(§9.2 결정표). 세 흐름과, 화면 여럿을 지나는 흐름(보고서의 경고 → 원고의 그 자리, 바꾼 표지 → 서재, 끌어 놓은 파일 → 가져오기, 1,000 챕터 책)은 `apps/editor/e2e/flows.spec.ts` 에 있다. 다시 내보낸 책은 로컬 epubcheck 로 오류 0 을 본다. Calibre 의 `ebook-convert` 는 버전과 sha256 을 `apps/editor/e2e/support/calibre.ts` 에 고정하고 공식 배포처에서 받는다. 리눅스에서만 돌고, macOS 에서는 같은 자리에서 우리 파서로 글을 읽는다. |
| 로그인한 브라우저 | Playwright(chromium + webkit) + 로컬 Convex 백엔드 | 빌드한 편집기를 로그인한 작가로 열어 진짜 함수, 권한 확인, 작업자를 지난다. 계정과 클라우드를 쓰지 않는다. 함수를 임시 폴더에 옮겨 `blobStore.ts` 만 가짜 Blob 을 부르는 것으로 바꿔 올리고, 모양이 다르면 타입 검사가 막는다. SVG 정화는 작업자가 실제 Blob 의 주소만 받아 빠지고, epubcheck 는 Sandbox 가 없어 「검사하지 못함」으로 끝나는 것까지 본다. 돌리는 법은 `apps/editor/e2e/README.md` 에 있다. |
| 시각 회귀(미리보기 iframe과 화면) | Playwright 의 `toHaveScreenshot()` | 픽스처 챕터마다 미리보기를 그려 기준 그림과 견줌. HTML diff 로 못 잡는 직렬화기·스타일 표류를 잡음. 부품 모음, 서재, 집필 화면은 밝은 것과 어두운 것을 한 장씩 봄(`docs/runbooks/visual-regression.md`). |
| 접근성 | 편집기와 미리보기 iframe 안의 axe-core | **편집기 화면**: CI 의 WCAG 2.1 AA 게이트(AA 위반이면 빌드 실패). 밝은 화면과 어두운 화면을 모두 봄. axe 가 보지 못하는 키보드 동작(`docs/SCREENS.md` §3.5)은 화면마다 테스트로 적음. `docs/SCREENS.md` §1 의 모든 주소와 모든 창을 `apps/editor/e2e/accessibility.spec.ts` 의 표가 연다. 창을 새로 만들면 한 줄을 더한다. `apps/editor/e2e/axe-allowlist.json` 은 비어 있고, 넣는 항목 `{rule, target, reason}` 은 PR 에 근거 필요. **미리보기 iframe**: AA 문서 규칙만(제목 순서, 이미지 alt 유무, 루비 `<rt>`/`<rb>` 의미, 언어 속성). 미리보기는 작가 내용을 렌더하므로 편집기 크롬은 범위 밖. |
| 유효성(외부) | epubcheck CLI(고정 버전) | 버전과 sha256 은 `packages/epub-validate/src/toolchain.ts` 에 고정하고, 파일은 공식 배포처에서 받아 확인한다(ADR-0025). JRE 도 같다. 설치하지 않으면 테스트가 실패하며 설치 명령을 알려 준다. 브라우저 테스트만 처음에 스스로 받는다. 모든 내보내기 테스트가 오류 0 을 단언. 테스트는 `checkFixture()`(`@epub/epub-validate/testing`)로 부르며, 여기서만 JVM 의 최적화 컴파일러를 끈다(`-XX:TieredStopAtLevel=1`). 한 번에 드는 CPU 시간이 8~11초에서 3초쯤으로 준다. 운영은 켠 채로 둔다(ADR-0025). 기대 경고는 `KNOWN_WARNINGS.md` 에 `{rule_id, fixture, reason}` 으로 둠. 추가하려면 PR 근거 필요, epubcheck 업그레이드는 의도된 변경으로 결정 기록. 호출당 60 s 시간 제한. 시간을 넘기거나 보고서가 망가지면 이슈가 아니라 실행 실패다. Sandbox 는 이 컴퓨터의 프로세스로 흉내 낸다(`packages/epub-validate/tests/fakeSandbox.ts`). 멈추면 VM 처럼 안의 프로세스도 모두 끝나고, 테스트 실행기가 갑자기 죽어도 프로세스와 임시 폴더를 남기지 않는다. |
| 성능 예산 | Playwright(타이핑, 미리보기), Vitest(내보내기). GitHub 이 주는 러너 | `docs/REQUIREMENTS.md` §8 의 세 p95 목표. N ≥ 30회, 가운데 80% 절사 평균 보고, 기준선은 같은 러너에서 번갈아 잰 PR 의 base 다. 러너마다 빠르기가 달라 다른 날의 값과 견주지 않는다. 레포가 공개라 셀프호스트 러너는 쓰지 않는다. 남이 올린 PR 의 코드가 우리 기계에서 돌 수 있다. 게이트는 **두 조건**. `p95 > 절대 예산` **그리고** `중앙값 > 기준선의 1.2배`. 한 조건만 넘으면 CI 를 실패시키지 않음(잡음 깜빡임 방지). 걸리면 「성능 예산」 job 이 실패하고, PR 의 코드를 돌리지 않는 job 이 `perf-regression` 라벨을 단다. 소유자가 확인할 때까지 머지하지 않는다. 다시 통과하면 라벨을 뗀다. 판정과 보고는 `fixtures/src/performanceGate.ts`, 재는 코드는 `apps/editor/e2e/performance.spec.ts` 와 `fixtures/performance/buildEpub.test.ts` 다. 내보내기는 `long-series.epub` 의 책으로 `buildEpub` 만 재며, Convex 와 Blob 을 오가는 시간과 epubcheck 의 시간은 빠진다. 미리보기는 이 컴퓨터의 사이트와 백엔드를 쓰므로 CDN 과 Convex 를 오가는 시간이 빠진다. |
| 소프트 삭제 수명주기 | Vitest + `convex-test` | (a) 소프트 삭제된 프로젝트는 서재 목록과 모든 함수에서 숨음. (b) 휴지통 목록에서 보임. (c) 복원하면 챕터까지 그대로 돌아옴. (d) 30일 뒤 정리 작업이 모든 행과 파일을 지움(목록 대조 검사). Blob 이 실패하는 동안에는 프로젝트 행이 남고, 되살아나면 끝까지 지움. (e) 도중에 멈춘 영구 삭제가 다음 실행에서 끝남. |
| 리더 앱 스모크 | 릴리스 때 수동 | 샘플 내보내기가 Apple Books, Calibre, Google Play Books 에서 깨끗이 열림. 릴리스 체크리스트로 추적. |

### 12.2 픽스처 EPUB

두 디렉터리를 둔다. `fixtures/synthetic/` 은 `fixtures/scripts/build-fixtures.ts` 가 만들며 빠르고 결정적이다(왕복과 보안 테스트용). `fixtures/real/` 은 Project Gutenberg 와 위키문헌에서 고른 퍼블릭 도메인 EPUB 이다(실세계 특이점 테스트용). 테스트는 두 세트 모두에 대해 단언한다.

합성 픽스처는 `epub-build` 를 부르지 않고 따로 적은 코드로 만든다. 부르면 쓰기 모듈의 결함이 픽스처에도 들어가 왕복에서 보이지 않는다. ZIP 은 압축하지 않는다. DEFLATE 의 결과가 zlib 버전과 CPU 에 따라 달라 바이트가 같다고 단언할 수 없다. 큰 것(`long-series.epub`, `edge/oversize-compressed.epub`)은 커밋하지 않고 테스트가 만들며, sha256 은 다른 것과 함께 `SHA256SUMS` 에 있다.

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
- `vertical-writing.epub` — 비목표. 파서가 `EpubError`(`vertical-writing`)로 깔끔히 거절하는지 단언

**실물(퍼블릭 도메인)**

- `real/gutenberg-en-short.epub`, `real/gutenberg-en-epub2.epub` — Project Gutenberg 의 EPUB 3 과 EPUB 2. 상표 조건 때문에 받은 그대로 두고 라이선스 전문을 빼지 않는다. 한국어 책은 없다. Project Gutenberg 의 한국어 항목은 저작권이 남은 사전(#5739) 하나뿐이다.
- `real/wikisource-kr-classical.epub` — 한자와 옛한글이 든 훈민정음(1446)
- `real/wikisource-kr-poems.epub` — 김소월의 「진달래꽃」(1925). 챕터 129개
- 실세계 비호환을 만날 때마다 두세 개 더한다.
- **라이선스 목록 집행.** `fixtures/real/LICENSES.json` 이 모든 `.epub` 의 `{ filename, source_url, license_spdx, attribution, sha256 }` 과 미국·한국에서 저작권이 끝난 근거, 나누는 조건, 고친 것을 담는다. YAML 파서를 새로 들이지 않으려고 JSON 으로 적는다. CI(`fixtures/scripts/check-fixture-licenses.ts`)가 목록에 없는 `.epub`, 없는 파일을 가리키는 항목, sha256 이 다른 파일이 있으면 빌드를 실패시킨다.

**합성 생성기 재현성.** `fixtures/synthetic/` 의 모든 픽스처는 `fixtures/scripts/build-fixtures.ts` 가 고정 시드(`FIXTURE_SEED = 0xe90b`. 원 스펙의 `0xEPUB` 은 16진수가 아니다)와 생성기 버전 상수(`FIXTURE_GENERATOR_VERSION = 1`)로 만든다. 같은 시드와 버전이면 바이트까지 같다(CI 가 `SHA256SUMS` 와 커밋된 파일로 단언). 버전은 책마다 패키지 문서에 적힌다. 버전을 올리려면 달라진 이유를 커밋에 적고 픽스처 기반 스냅샷을 모두 다시 본다.

**시각 회귀 예산.** 미리보기는 `{정상 경로 픽스처 셋} × {밝은, 어두운} × {첫, 가운데, 마지막 챕터}` 로 18장, 화면은 10장 안쪽으로 묶는다. Playwright 의 스크린샷 비교를 쓰고 기준 그림을 레포에 커밋한다. Chromatic 과 Percy 는 무료 한도를 넘으면 돈이 들어 쓰지 않는다. 미리보기의 18장은 `apps/preview/e2e/pictures/` 에 있고, 틀 안쪽의 폭(272px)으로 챕터 전체를 찍는다. `with-ruby` 는 챕터가 하나, `heavy-footnotes` 는 둘이라 같은 그림이 겹쳐 서로 다른 그림은 12장이다. 글자의 모양은 운영체제와 글꼴에 따라 달라지므로 버전을 고정한 Playwright 컨테이너의 chromium 에서만 찍고 견준다. 그림이 바뀌면 PR 의 diff 에 보인다. 미리보기를 다시 찍는 명령은 `README.md` 의 「Preview deploy」에 있다.

**보안 회귀(합성)**

- `edge/xxe-opf.epub`, `edge/billion-laughs.epub`, `edge/drm.epub`, `edge/oversize-compressed.epub`(80 MB 바로 위) — 하드 실패
- `edge/polyglot-image.epub`(유효한 HTML 이기도 한 PNG) — 실패가 아니라 `image/png` 로만 읽힌다
- `edge/svg-with-script.epub` — 스크립트가 든 SVG 하나
- `edge/malicious-svg.epub` — 공격마다 SVG 하나씩 여덟 개(이벤트 속성, `<foreignObject>`, 링크, SMIL, 파일 밖의 주소, CSS, 겹치거나 틀린 `id`, PNG 라고 적은 SVG). `parseEpub` 은 두 책을 읽고 `isUnsanitizedSvg` 를 붙인다. 정화하지 않고 내보내면 epubcheck 오류가 나는 것도 단언한다
- ZIP 폭탄, 합계와 항목 수의 초과, 경로 탈출은 커밋하지 않는다. `packages/epub` 의 테스트가 실행할 때 메모리에서 만든다.

---

## 13. 관측

로그는 한 줄에 JSON 하나다. Convex 함수는 `convex/log.ts`, 작업자는 `apps/worker/src/log.ts` 에서만 남긴다. 이벤트와 필드의 전체 목록은 두 파일의 `LogEntry` 타입이다.

**담는 것.** 정해진 이름, 숫자, 우리가 정한 코드, 작업·프로젝트·사용자 id 만 담는다. 아무 글자나 받는 필드가 없어 원고, 책 제목, 파일 이름, 서명 주소, 토큰을 넘기면 타입 검사가 막는다. 밖에서 온 글자는 실행할 때 거른다.

- 작업자가 잡은 오류는 이름과 코드만 적는다. 우리 오류 클래스의 코드, 운영체제의 오류 이름(`ENOSPC`), 백엔드의 `ConvexError` 코드가 아니면 `other` 다. 메시지와 원인은 적지 않는다.
- epubcheck 의 코드는 `RSC-005` 꼴이 아니면 `other` 로 센다.
- 어긋난 인자도 로그에 남지 않게 래퍼가 검사한다(§5.2). 그러지 않는 공개 함수가 있으면 감사 테스트가 실패한다. Convex Auth 가 만든 함수는 예외로 이름을 적어 둔다.

### 13.1 지금 있는 것

**작업의 끝은 Convex 의 `job.ended` 하나로 센다.** 행을 끝난 상태로 바꾸는 mutation 이 남긴다. `kind`(`import`, `export`), `jobId`, `projectId`, `userId`, `ms`, `result` 가 있다. 가져오기에 프로젝트가 아직 없으면 `projectId` 가 없다. `ms` 는 작업을 시작한 때부터다. 시작하지 못한 가져오기는 올리기를 요청한 때부터다.

| 알고 싶은 것 | 이벤트 | 남기는 곳 |
|---|---|---|
| 가져오기와 내보내기의 시간과 결과 | `job.ended`. `result` 는 `done`, `failed`, `duplicate`(가져오기), `superseded`(내보내기) | Convex |
| 실패한 이유. 마감 초과, 작업자를 부르지 못함도 여기 있다 | `job.ended` 의 `error`. 마감 초과는 `deadline-exceeded` | Convex |
| 밀려난 비율 | `job.ended` 가운데 `superseded` 의 비율 | Convex |
| 책이 검증을 통과했나 | 끝난 내보내기의 `job.ended` 에 있는 `validation` | Convex |
| 코드별 가져오기 경고 | `import.warnings_by_code`. 드러낸 책마다 한 줄이고 일어난 횟수를 더한다. `omitted` 는 500건 상한을 넘어 코드를 잃은 경고의 건수라 횟수와 더할 수 없다. 0 이 아니면 코드별 수가 실제보다 적고, 뒤쪽 챕터에만 있는 코드는 빠질 수 있다 | Convex |
| 코드별 epubcheck 오류 | `epubcheck.errors_by_code`. epubcheck 를 돌린 때만 남고 캐시를 쓰면 남지 않는다. 경고는 세지 않는다. `omitted` 는 잘려서 등급도 코드도 모르는 수 | Convex |
| 검증 캐시의 적중률 | `epubcheck.requested` 의 `answer`. `cached` 와 `run` 의 비율. 건너뛴 것은 `skipped-by-user`, `skipped-rate-limited` | Convex |
| 정리에서 지운 수 | `cleanup.deletions`. `task` 는 `convex/cleanup/` 의 파일 이름. 한 묶음마다 한 줄이고 지운 것이 없으면 남지 않는다. `abandoned`, `orphans` 는 지우기로 한 수, `files` 는 Blob 에서 지운 수, `chapters` 와 `autosaves` 는 챕터가 아니라 버전의 수, `clips` 는 계정과 함께 지운 상용구의 수, `trash` 는 영구 삭제를 시작한 프로젝트 수, `purge` 는 지운 행의 수다 | Convex |
| 지우지 못한 파일 | `files.delete_retries`, `files.delete_stuck`(10번 넘게 실패) | Convex |
| 어긋난 파일, 저장량 | 일주일에 한 번 `files.drift`, 종류마다 `files.stored`(파일 수와 바이트), `files.largest_project` | Convex |
| 작업자 호출의 실패 | `jobs.worker_call_failed`(시도 번호와 HTTP 상태. 답이 없으면 0), `jobs.worker_call_lost`(몇 번째 호출이 사라졌는지) | Convex |
| 편집기에서 올린 SVG | `svg.worker_call_failed`(HTTP 상태), `svg.worker_not_configured` | Convex |
| 저장 충돌 | `chapter.save_stale`. `chapters.save`, `chapters.saveManual`, `chapterOps.restore`, `chapterOps.split` 이 오래된 저장이라고 답할 때마다 한 줄 | Convex |
| 밀린 저장 | `editor.saves_delayed`. 밀린 챕터의 수(`chapters`)와 가장 오래 밀린 시간(`oldestMs`). 화면이 `editorEvents.record` 로 알린다 | Convex |
| 복구 제안 | `editor.restore_offered`. `serverAhead` 는 그 사이 서버에 다른 저장이 있었는지다. 화면이 같은 함수로 알린다 | Convex |
| 작업자가 한 번 돈 시간과 메모리 | `job.finished`, `job.stopped`(이미 끝났거나 밀려났다는 답을 듣고 멈춤), `job.failed`(오류의 이름과 코드) | 작업자 |
| 단계마다 걸린 시간, 책의 크기 | `import.measured`, `export.measured`. epubcheck 의 시간은 내보내기의 `validate` 단계다. 캐시를 썼거나 건너뛴 내보내기에도 짧은 값이 있고 두 번 돌리면 합친 값이므로, `jobId` 로 `epubcheck.requested` 의 `run` 과 묶어 본다 | 작업자 |
| epubcheck 가 답하지 않은 이유 | `validation.failed`. Vercel 의 HTTP 상태도 있다. 답을 적지 못했으면 `not-saved` | 작업자 |
| SVG 정화 | `svg.rejected`(거절한 이유), `svg.transfer_failed`(Blob 과 주고받지 못함), `svg.sanitizer_down`(스레드가 뜨지 않음. 배포가 잘못된 것이다) | 작업자 |

**편집기의 숫자는 화면이 말한 값이다.** 서버는 0 이상의 정수로, 챕터 수는 8 192, 시간은 24시간까지로 자를 뿐 맞는지 확인하지 않는다. 한도를 집행하는 데 쓰지 않는다. 비율 대신 횟수를 남기는 이유는 `docs/SCREENS.md` §15 에 있다.

작업자의 `job.*` 는 작업의 결과가 아니라 함수가 돈 것을 적는다. 같은 요청이 두 번 오면 두 줄이고, 함수가 죽으면 한 줄도 없다. `peakRssMb` 는 인스턴스가 뜬 뒤 가장 많이 쓴 메모리다. 한 인스턴스가 여러 작업을 하므로, `peakRssMbAtStart` 보다 클 때만 이 작업이 도는 동안 늘어난 것이다. 메모리가 모자라 죽으면 `job.ended` 의 `deadline-exceeded` 만 남는다.

**Convex 의 줄은 실제로 일어난 일보다 많을 수 있다.** mutation 이 다른 쓰기와 부딪히면 Convex 가 처음부터 다시 돌리는데, 버려진 실행의 로그도 남는다. 예외로 되돌린 mutation 의 로그도 남는다. 로컬 백엔드에서 한 행을 고치는 mutation 12개를 함께 부르니 12개가 모두 한 번씩 적용됐고 로그는 33줄이었다(2026-12-27, convex 1.52.0). 버려진 실행의 줄은 값까지 틀릴 수 있다. 세기 전에 이렇게 거른다.

- 작업의 줄은 `jobId` 로 묶는다. 작업은 한 번만 끝나므로 한 작업에 `job.ended` 가 둘 이상이면 하나만 맞다.
- 로그 스트림의 `function_execution` 이벤트에 `occ_info` 가 있거나 실패한 실행의 줄은 버린다([Log Streams](https://docs.convex.dev/production/integrations/log-streams/)). `jobId` 가 없는 `cleanup.deletions` 같은 줄은 이것으로만 가릴 수 있다.
- 로그 스트림은 줄을 잃거나 두 번 보낼 수도 있다. 정확한 값은 `imports` 와 `exports` 의 행에 있다. 한도를 집행하는 수(오늘의 epubcheck 실행 수, 저장량)는 로그가 아니라 `validationRuns`, `usageDays`, `ownerUsage` 에 있다.

### 13.2 뒤로 미룬 것

- **`docSchemaVersion` 분포.** v1 과 v2 가 섞여 있지만 이전이 문서를 그대로 두므로 볼 것이 없다. 문서를 바꾸는 첫 이전 때 넣는다(D14).
- **모든 프로젝트의 저장량.** 지금은 가장 큰 하나만 남긴다. 한도는 작가마다이고 `ownerUsage` 가 센다.
- **Convex 와 Blob 의 사용량**(데이터베이스 I/O, 저장량, 고급 작업 수). 우리 코드가 알 수 없다. 두 서비스의 대시보드에서 본다.
- **로그 드레인.** 관측 서비스를 고르지 않았다. Vercel 은 로그 드레인, Convex 는 로그 스트림(Pro 요금제)으로 보낼 수 있다.
- **오류 추적.** 서비스를 고르지 않았다. 붙일 때도 오류에는 로그와 견줄 작업 id 만 넣고 챕터 내용은 넣지 않는다.

---

## 14. 알려진 부채

MVP 가 안고 가는 부채다. 어느 것도 MVP 를 막지 않지만 출시 전에 담당자와 함께 부채 목록에 올라 있어야 한다. "해결됨" 표시는 원 스펙 §11.C 가 정책을 정했다는 뜻이다(수치는 `docs/REQUIREMENTS.md`).

| ID | 부채 | 지금 막지 않는 이유 | 언제 문제가 되나, 할 일 |
|---|---|---|---|
| D1 | 백업. RPO/RTO 문서 없음. 파일은 백업이 없다. | Convex 백업은 행만 담는다. 일일 백업은 Pro 요금제, 7일 보관이다. Vercel Blob 에는 자체 백업이 없어 저장소를 잃으면 이미지와 원본 EPUB 을 되살릴 수 없다. 원고 본문은 Convex 에 있다. | 첫 데이터 손실 사고. 출시 전에 복원 런북을 쓴다. 복원은 기존 데이터를 지우고 덮으므로 `FILE_DELETION_PAUSED` 로 파일 지우기를 먼저 멈춘다. 끝난 뒤 어긋남 점검을 돌리고, 되살아난 작업이 실패로 처리되었는지 본다(ADR-0023). 2인 승인은 해결됨. |
| D2 | 단일 리전. Convex 는 시드니, Blob 과 작업자는 싱가포르다. Convex 배포와 Blob 저장소의 리전은 만든 뒤 바꿀 수 없다. | 저장은 비동기이고 타이핑과 미리보기는 로컬이라 지연이 글쓰기를 막지 않는다. | 리전을 잘못 골랐을 때. 새 배포나 저장소로 옮겨야 한다. 두 리전 사이의 왕복이 가져오기 시간에 보이면 다시 본다. |
| D3 | Convex 와 Vercel Blob 종속. | EPUB 모듈은 둘 다 모른다. Blob 은 `blob-store` 하나만 안다. | 옮겨야 할 때. 백엔드 함수는 다시 써야 한다(ADR-0018). Blob 은 모듈 하나와 파일 복사다. |
| D4 | 삭제 런북. | 순서는 정해졌다. 파일을 `deleting` 으로 적고, Blob 에서 지우고, 파일이 다 없어지면 프로젝트를 지운다(ADR-0023). | 첫 "지웠는데 파일이 남아 있다" 신고. 출시 전 확인 절차를 런북으로 쓴다. |
| D5 | 스키마 버전 다운그레이드. | 버전은 앞으로만 가고 미래 문서는 시끄럽게 거절한다(ADR-0015). | 스키마 상승을 넘는 롤백 때. 배포 체크리스트가 역방향 이전 보조 코드를 요구. |
| D6 | 브라우저 매트릭스. | Playwright 는 chromium + webkit. Firefox/Edge 는 안 봄. | Safari/iPad Pro 작가의 버그. 첫 비 Chromium 이슈가 나오면 CI 에 Firefox 채널 추가(해결됨, 정책 확정). |
| D7 | 성능 예산. | 정량 목표가 없었다. | 성능이 조용히 회귀할 때. 해결됨. 세 p95 목표(`docs/REQUIREMENTS.md` §8)와 두 조건 게이트(이 문서 §12.1). |
| D8 | 접근성 범위. | axe-core 는 붙였지만 통과 기준이 없었다. | 고객이 접근성 감사를 요구할 때. 해결됨. 편집기 WCAG 2.1 AA 게이트. |
| D9 | Apple Books / Calibre / Google Play Books 에서 "깨끗이 열림" 수용 스크립트. | 목표에 있지만 통과·실패 스크립트가 없었다. | 해결됨. Calibre 는 `apps/editor/e2e/flows.spec.ts` 가 `ebook-convert` 로 CI 에서 보고, 세 앱의 화면은 `RELEASE_CHECKLIST.md` 6절을 사람이 따라 한다. |
| D10 | 삭제 요청 권리 준수. | 버전 기록, 원본 `.epub`, 내보내기, 백업을 보관한다. "내 계정 삭제" 흐름은 설계되지 않았다. 책에 딸리지 않는 상용구를 지우는 함수는 있으나(§5.7) 부르는 곳이 없다. | 첫 개인정보 요청. 30일 소프트 삭제 정책은 해결됨(ADR-0023). 흐름 설계는 Auth 하위 프로젝트가 들어올 때. |
| D11 | 공급망 감시. | lockfile 고정과 Renovate 는 있다. | 우리에게 영향을 주는 첫 epubcheck CVE. 업그레이드 주기는 해결됨(분기 검토). JVM CVE 대응 런북은 아직 없음. |
| D12 | epubcheck 를 돌릴 곳. | 해결됨. Vercel Sandbox 다(ADR-0025). 멈춘 검증의 처리도 해결됨(§10.2 5단계, ADR-0021 5번). | Sandbox 의 만들기 실패나 한도 때문에 `'failed-to-run'` 이 느는 경우. |
| D13 | 순서 바꾸기와 저장의 경합. | 해결됨. 순서 바꾸기는 mutation 하나이고 트랜잭션이 경합을 다시 돌린다. 위치 간격이 다 차면 같은 mutation 이 가까운 1 001개까지만 다시 편다(§5.1). | 다시 편 자리에도 끼울 곳이 없다는 오류. 챕터 1 000개가 소수의 한계까지 몰려야 난다. |
| D14 | 대규모 스키마 이전 순서. | 읽을 때 게으르게 이전한다(v2 에서 정함). v2 의 이전은 문서를 그대로 두어 비용이 없다. 문서를 바꾸는 이전이 생기면 1000 챕터 프로젝트의 첫 내보내기가 모두 이전한다. | 문서를 바꾸는 첫 이전. 그때 내보내기 시간을 재고 미리 이전할지 다시 본다. |
| D15 | 버전 기록의 데이터베이스 증가. | 단계별 보존은 개수를 묶지 바이트를 묶지 않는다. 25 KB × 보존 약 25개 × 1 000 챕터 = 프로젝트 하나에 약 625 MB 다(계산값). 정리 전에 쌓이는 자동 저장도 있다. 25 KB 챕터를 쉬지 않고 쓰면 한 시간에 약 11 MB, 1 MB 챕터면 약 450 MB 다. Starter 요금은 GB 당 월 $0.22 다. 작가당 5 GB 한도는 파일만 센다. | 첫 저장 비용 급증. 작가별 본문 바이트 한도를 그때 더한다. |
| D16 | 소프트 삭제된 원본 `.epub` 의 보관. | 해결됨. 휴지통에 있는 동안 남고 영구 삭제 때 함께 지운다(§7.5). | 개인정보 감사. 삭제 런북(D4)에 명시. |
| D17 | 정리 작업의 자격 증명. | 행 정리는 Convex 내부 함수라 자격 증명이 없다. 파일 지우기는 서명에 쓰는 것과 같은 저장소 토큰을 쓴다. Blob 에는 삭제만 되는 장기 토큰이 없다. | 토큰이 샜을 때. 교체 런북(D20)을 따른다. |
| D18 | OPF `dc:identifier` 의 출처. | 해결됨. 프로젝트 id 에서 계산한 UUIDv5 를 `urn:uuid:` 로 쓴다(`packages/epub` 의 `bookIdentifier`). 저장할 것이 없고, 다시 내보내도 같아 리더 앱이 같은 책으로 본다. ISBN 은 `urn:isbn:` 식별자로 따로 적는다. 가져온 책의 원래 식별자는 ISBN 만 남는다. | 계산에 쓰는 이름공간 UUID 나 프로젝트 id 가 바뀔 때. 이미 내보낸 책이 리더 앱에서 다른 책이 된다. |
| D19 | 가져오기 전 덮어쓰기 기록을 만드는 곳. | 가져오기는 언제나 새 프로젝트를 만들므로 MVP 에는 기존 챕터를 덮는 경로가 없다. 원 스펙의 용어와 값만 남아 있다. | 기존 프로젝트로 가져오는 기능을 넣을 때. 넣지 않기로 하면 용어와 값을 뺀다. |
| D20 | Blob 토큰 교체 런북. | 토큰은 Convex 환경 변수 한 곳에만 있다. | 토큰 유출이 의심될 때. 출시 전에 쓴다. 교체하는 동안 서명이 실패하는 시간을 잰다. |
| D21 | 내보낸 책에서 폰트가 쓰이지 않는다. 파일만 들어간다. | 어느 글에 어느 폰트를 쓸지 책 모델에도 편집기에도 없다. 임의로 본문에 씌우면 장식용 폰트가 본문이 될 수 있다. | 작가가 올린 폰트로 읽히기를 기대할 때. 폰트를 고르는 자리를 정하고, 미리보기와 `epub-build` 가 같은 `@font-face` 를 쓰게 한다. |
| D22 | 약 500 MB 를 넘는 책은 내보낼 수 없다. Vercel 함수의 `/tmp` 가 500 MB 다([Runtimes](https://vercel.com/docs/functions/runtimes)). 같은 함수에서 함께 도는 내보내기가 나눠 쓴다. | 1 000화 책의 본문은 EPUB 으로 몇 MB 다. 10 MB 이미지가 50장쯤 있어야 닿는다. 넘으면 `worker-failed` 로 끝난다. 그때 같은 함수에서 파일을 쓰던 다른 내보내기도 함께 실패할 수 있다. | 작업자의 `job.failed` 에 `ENOSPC` 가 보일 때. 만들면서 바로 올리려면 크기를 먼저 알아야 하므로 두 번 만든다. |
| D23 | 큰 가져오기 둘이 한 인스턴스에서 겹치면 메모리가 모자랄 수 있다. 책 하나가 최대 1.7 GB 를 쓰고 인스턴스는 2 279 MB 다. | 70 MB 책 둘은 겹쳐도 1 678 MB 로 끝났다(2026-12-28, 실제 배포). 본문까지 상한 가까이 채운 책끼리는 보지 않았다. 죽으면 두 작업 모두 마감에 `deadline-exceeded` 로 끝나고 남는 것이 없다. 작가가 다시 가져오면 된다. | 가져오기의 `job.ended` 에 `deadline-exceeded` 가 보일 때. 인스턴스마다 큰 가져오기를 하나만 돌리거나 Vercel Pro 의 4 GB 로 옮긴다. |
| D24 | 이미지가 많은 책의 내보내기가 30초 예산을 넘는다. 1 000챕터와 이미지 500장이 51.9초다. | 글만 있는 1 000챕터 책은 22.8초로 예산 안이다. 내보내기는 280초 안에 끝난다. 만들 때 이미지를 하나씩 읽어 여기에 21.6초를 쓴다. | 작가가 이미지 많은 책을 내보내고 오래 기다릴 때. 이미지를 몇 개씩 미리 읽는다. |
| D25 | 배포 전체의 쓰기 한도(1초에 4 MiB)를 모든 작가가 나눠 쓴다. 큰 가져오기나 정리가 도는 동안 다른 작가의 호출이 `Too many writes per second` 로 거절된다. 2026-12-28 에 개발 배포에서 확인을 여럿 함께 돌리자 `imports.begin` 이 걸렸다. | 거절된 mutation 은 아무것도 쓰지 않는다. 작업자는 스스로 다시 부른다(§7.2). 화면의 mutation 은 서버가 연결을 닫고 Convex 클라이언트가 이어서 다시 보내므로 그대로 성공한다(2026-12-28, 로컬 백엔드). action 은 다시 보내지 않아, 화면이 쓰는 action 인 `imports.requestUpload`, `imports.begin`, `assets.requestUploads`, `assets.register` 를 쉬었다가 세 번까지 부른다(`apps/editor/src/lib/insist.ts`). 넷 모두 다시 불러도 안전하다. 까닭을 모르는 실패를 모두 다시 부르므로, 자리를 예약한 뒤 실패한 `requestUploads` 는 정리 작업이 지울 때까지 예약을 더 남길 수 있다. | 세 번 불러도 실패하는 일이 잦을 때. Convex 요금제를 올린다. |
| D26 | 책 전체에서 바꿀 때마다 바뀐 챕터의 앞 본문이 영구히 남는다. 1 000화를 모두 바꾸면 한 번에 약 15 MB 다. | 되돌릴 길을 잃는 것보다 싸다. 흔한 말을 거듭 바꾸는 일은 드물다. 책을 영구 삭제하면 함께 지워진다. | 데이터베이스 용량이 늘 때. 챕터마다 최근 몇 개만 남기거나 날을 정해 지운다. |

---

## 15. 원 결정 로그 대응표

원 스펙 §12 의 결정 44개가 어디로 갔는지 적는다. 되돌리기 어렵고 이유가 필요한 것은 ADR 로, 나머지는 이 문서나 `docs/REQUIREMENTS.md` 에 남겼다. Convex 로 옮기면서 바뀐 것은 화살표로 표시한다.

| # | 결정 | 위치 |
|---|---|---|
| 1 | 서버 측 EPUB 파이프라인 | ADR-0001 |
| 2 | ProseMirror JSON 원본 | ADR-0002 |
| 3 | 하이브리드 편집기 배치 | REQUIREMENTS §5.1 |
| 4 | EPUB 2 자동 승격, 레거시 모드 없음 | ADR-0005 |
| 5 | 가져오기·내보내기 항상 비동기 | ADR-0006 → ADR-0021 |
| 6 | 내용 sha256 에서 나온 멱등 키 | ADR-0007 → ADR-0020, ADR-0011 |
| 7 | 스테이징 업로드 + 스위퍼 | ADR-0007 → ADR-0020(스테이징 없음), ADR-0023 |
| 8 | 원본 `.epub` 보관 | REQUIREMENTS §5.3, 이 문서 §7.5 |
| 9 | 검증 캐시 + 프로젝트별 하루 상한 | ADR-0012 |
| 10 | 애플리케이션 검사 위 RLS | ADR-0008 → ADR-0019(RLS 없음) |
| 11 | MVP 에 루비 마크 | REQUIREMENTS §5.2 |
| 12 | 단계별 자동 저장 보존 | REQUIREMENTS §5.5, 이 문서 §9.4 |
| 13 | 낙관적 동시성 + IndexedDB, CRDT 아님 | ADR-0010 |
| 14 | DRM 거절, 폰트 난독화 지원 | ADR-0016 |
| 15 | 인증 공급자를 고르지 않음 | ADR-0009 → ADR-0022, §3 |
| 16 | `validation_runs` 카운터 테이블 | ADR-0012, §5.1 |
| 17 | `updated_at` 이 아닌 단조 `version` | ADR-0010 |
| 18 | 두 단계 Blob 업로드 + 서버 재해시 | ADR-0007, ADR-0020 |
| 19 | 매 저장 서버 측 문서 검사 | §9.3 |
| 20 | 비정규화 `owner_id` | ADR-0008 → ADR-0019 |
| 21 | `current_user_id()` 예외, 세션 모드 풀러 | ADR-0008 → ADR-0019(풀러 없음) |
| 22 | 직렬화기·빌드 모듈 분리 | ADR-0004 |
| 23 | `chapter-ops` 도메인 층 | ADR-0004 |
| 24 | `validation_results` 서버 내부 전용 | ADR-0012 |
| 25 | `project_version` 멱등 + 밀어내기 | ADR-0011 |
| 26 | epubcheck 격리 함수 | ADR-0012 → ADR-0025(Sandbox) |
| 27 | 미리보기 = 별도 Vercel 프로젝트, 별도 eTLD+1 → 주소는 `vercel.app`, 우리 스크립트 하나를 허용 | ADR-0013 |
| 28 | 계정 단위 한도 | REQUIREMENTS §7, ADR-0012 |
| 29 | 공유 `canonicalizeXHTML()`, 정규형 일치 | ADR-0004, §12.1 |
| 30 | 스위퍼 불변식 | ADR-0007 → ADR-0023, §5.7 |
| 31 | `validateShape` / `validateReferences` 분리 | ADR-0004, §9.3 |
| 32 | 소프트 삭제 스키마 | ADR-0014 → ADR-0023 |
| 33 | `WITH CHECK` + 특권 역할만 `owner_id` 변경 | ADR-0008 → ADR-0019 |
| 34 | Postgres 역할 셋 | ADR-0008 → ADR-0019(역할 없음) |
| 35 | 밀려난 내보내기는 6단계 전에 멈춤, 클라이언트 자동 이동 | ADR-0011 |
| 36 | SVG 정화는 새 경로에 기록 | ADR-0007 → ADR-0020, §8.1 |
| 37 | `imports/_staging/`(`projects/_pending/` 에서 개명) | ADR-0007 → 없어짐(ADR-0020) |
| 38 | `audit_log` 테이블 | §5.1, REQUIREMENTS §6 |
| 39 | 두 조건 성능 게이트 | §12.1 |
| 40 | `shouldOfferRestore()` 결정표 고정 | §9.2, ADR-0010 |
| 41 | `normalize()` 세 법칙 | §12.1 |
| 42 | `canonicalizeXHTML()` 정답 쌍 테스트 | §12.1 |
| 43 | `imports` 부분 유일 제약 + 중복 클릭 정리 | ADR-0007 → ADR-0020, §7.4 |
| 44 | 미리보기 CSP 좁힘, 에셋 출처의 폰트 CORS/CORP | ADR-0013, ADR-0020, §8.2 |

### 15.1 원문의 모순과 정리

원 스펙 안에서 서로 어긋난 곳은 뒤에 내린 결정을 따랐다.

- §7 보안 표는 폰트에 `Content-Disposition: attachment` 를 붙인다고 했지만 §5.7 과 결정 #44 는 붙이지 않는다. 뒤의 것을 따른다(§8.2).
- §7 보안 표는 `chapter-codec.validate(doc)` 가 `image.src` 의 같은 프로젝트 소속까지 본다고 했지만 결정 #31 이 이를 `validateShape` 와 `validateReferences` 로 나눴다. 나눈 쪽을 따른다(§9.3).
- §8.2 내보내기 4단계의 모듈은 원문에서 `epub-build` 였지만 §2.3 이 ZIP 배치 불변식을 `epub-zip` 에 두므로 `epub-zip` 으로 적었다(`epub-build` 가 조율한다).
- §3.1 의 `validation_runs` 는 프로젝트 키 테이블인데 §10 은 작가별 실행 수도 여기에 남긴다고 했다. 작가별은 `usageDays`, 프로젝트별은 `validationRuns` 가 센다(§5.1).
- §11.C 계정 삭제 행의 "소프트 삭제 중 복원은 같은 2인 절차"는 계정 삭제 뒤 운영자가 되살리는 경우로 읽었다. 작가는 휴지통에서 직접 되살린다(ADR-0023).
- §5.7 은 표지에도 본문 이미지와 같은 허용 목록(GIF, SVG 포함)을 적용했지만 2026-12-21 오너 결정으로 표지는 PNG, JPEG, WebP 만 받는다(§8.1).
- §11.C 성능 예산은 "20% 넘게 회귀하면 CI 실패" 라 했지만 §9.1 과 결정 #39 는 두 조건 게이트다. 두 조건 게이트를 따른다.

---

## 16. 커밋된 Phase 1 코드 가운데 버리거나 바꿀 것

2026-12-26 기준 목록이다. 지우고 바꾸는 일은 Convex 백엔드 뼈대 티켓(epub-workspace#3)에서 한다. `vercel.ts` 만 예외다.

| 파일 | 처리 | 이유 |
|---|---|---|
| `packages/project-store/` | 버림 | Postgres 어댑터 뼈대. `pg`, `@types/pg`, `drizzle-kit`, `migrate` 스크립트까지 함께 |
| `packages/asset-store/` | 버림 | 내용이 없는 뼈대다. Blob 을 부르는 코드는 `packages/backend` 의 `blob-store` 로 간다. `@vercel/blob` 1.0.0 은 서명 주소를 지원하지 않으므로 3.0.1 이상을 `packages/backend` 에 새로 넣는다 |
| `packages/shared-types/src/ids.ts` | 버림 | UUID 브랜드 타입. Convex 의 `Id<"…">` 가 대신한다 |
| `packages/shared-types/src/domain.ts` | 버림 | 도메인 타입은 `schema.ts` 에서 나온다. 상태 이름과 메타데이터 필드는 §5.1 로 옮겼다 |
| `packages/shared-types/` 의 나머지 | 버림 | 위 두 파일이 전부인 패키지다 |
| `tsconfig.json` | 바꿈 | 없어지는 세 패키지의 `references` 를 `packages/backend` 로 |
| `package.json` | 바꿈 | `tsx` 는 마이그레이션 실행기용이라 뺀다. lint·포맷·훅 스크립트와 Biome 은 그대로 둔다(ADR-0024). `vitest`, `typescript` 는 `convex-test` 와 맞는 버전으로 올린다 |
| `pnpm-lock.yaml` | 다시 만듦 | 의존성이 바뀐다 |
| `.env.example` | 바꿈 | `DATABASE_URL_*`, `BLOB_READ_WRITE_TOKEN`, `TEST_NEON_*` 을 모두 빼고 Convex 변수 이름을 넣는다. Convex 함수가 읽는 변수는 `convex.config.ts` 에 선택으로 적고 `env` 로 읽는다(ADR-0024). Blob 토큰은 로컬 파일이 아니라 Convex 배포의 환경 변수에 둔다 |
| `.gitignore` | 바꿈 | 로컬 Convex 백엔드가 쓰는 `.convex/` 를 더한다 |
| `vercel.ts` | 바꿈 | 프로덕션 빌드 명령이 `convex deploy` 를 거치게 한다. Vercel 에 배포 키가 있어야 빌드가 되므로 뼈대 티켓이 아니라 Phase 1 마무리(epub-workspace#12)에서 키와 함께 한다. 분기는 `packages/backend/scripts/vercel-build.sh` 에 있다. `vercel.ts` 의 값은 모두 리터럴로 적는다. GitHub 연동 배포는 템플릿 문자열이나 상수가 있으면 빌드 전에 실패한다. `outputDirectory` 는 `apps/editor/dist/client` 이고 파일이 아닌 주소는 셸로 보낸다(ADR-0027). 없는 `assets/` 파일은 404 로 답한다. 셸로 답하면 새로 배포한 뒤 옛 화면이 HTML 을 스크립트로 읽는다. main 만 배포한다 |
| `README.md` | 바꿈 | 설치 순서와 패키지 설명 |
| `tsconfig.base.json`, `pnpm-workspace.yaml`, `.nvmrc` | 그대로 | 저장소와 무관하다 |
