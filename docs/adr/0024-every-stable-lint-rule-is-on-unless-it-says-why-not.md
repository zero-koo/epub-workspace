# ADR-0024 — Biome 의 안정된 규칙은 모두 켠다. 끈 규칙이 이유를 적는다

- **상태**: 수용됨
- **날짜**: 2026-12-26
- **관련**: `biome.json` · `biome/strict.mjs` · `.githooks/` · `.github/workflows/ci.yml` · zk-note 의 ADR-0050, ADR-0051

## 맥락

루트의 `pnpm lint` 는 패키지마다의 `lint` 를 부르는데 그런 스크립트가 하나도 없어 아무것도 검사하지 않았다. 포맷 규칙과 CI 도 없었다. 오너가 zk-note 를 따라 Biome 으로 맞추라고 정했다(2026-12-25). 코드가 거의 없는 지금은 기존 코드 때문에 봐줄 것이 없어, zk-note 보다 엄격하게 시작할 수 있다.

## 결정

**루트의 `biome.json` 하나로 레포 전체를 본다. `preset: "all"` 로 안정된 규칙을 모두 켜고, 끄려면 아래 표에 이유를 적는다. 「걸리는 곳이 많다」는 이유가 되지 않는다.** ESLint 와 Prettier 는 쓰지 않는다.

안정된 규칙의 많은 수가 정보 등급인데 `--error-on-warnings` 는 경고까지만 막는다. 그래서 `pnpm lint` 와 커밋 훅은 `biome/strict.mjs` 로 돌려 정보 등급까지 실패로 본다. 한 곳만의 예외는 그 자리에 `biome-ignore` 와 이유를 적는다.

### 어디서나 끈 규칙

| 규칙 | 이유 |
|---|---|
| `noVoid` | `noFloatingPromises` 와 부딪친다. 기다리지 않는 Promise 는 `void` 로 표시한다 |
| `useDefaultSwitchClause` | `useExhaustiveSwitchCases` 와 부딪친다. `default` 가 있으면 새 종류를 더했을 때 빠진 곳을 알려 주지 못한다 |
| `noTernary` | JSX 안에는 `if` 를 쓸 수 없고, `noLeakedRender` 는 `&&` 를 삼항으로 고치라고 한다. 겹친 삼항은 `noNestedTernary` 가 막는다 |
| `noContinue` | 이른 `continue` 를 막아 조건이 안으로 겹친다. 이른 `return` 을 쓰는 방식과 반대다 |
| `useAwait` | Promise 를 약속한 자리의 `async` 를 떼면 던진 오류가 거절이 아니라 그 자리에서 터진다. 동작이 바뀐다 |
| `noUnnecessaryConditions` | 바뀌는 값을 처음 값의 타입으로 본다. `useRef(false)` 뒤의 `if (!isShown.current)` 를 필요 없다고 한다 |
| `noUnresolvedImports` | 있는 이름을 없다고 한다. 타입 검사가 같은 것을 바르게 본다 |
| `noSecrets` | 긴 글자를 비밀 값으로 본다. 비밀 값은 컴퓨터마다의 gitleaks 훅이 본다 |
| `noMagicNumbers` | 이름 붙인 상수의 식(`30 * 24 * 60 * 60 * 1000`)까지 잡는다. 이름을 붙여도 뜻이 늘지 않는다 |
| `noJsxLiterals` | 번역할 글을 밖으로 빼게 한다. 화면의 말을 여러 언어로 둘 계획이 없다 |
| `noJsxPropsBind` | 받는 컴포넌트가 `memo` 일 때만 뜻이 있다. 아닌 곳에 `useCallback` 을 두르면 의존성만 는다 |
| `useExportsLast` | 내보내는 것을 위에, 도우미를 아래에 두어 위에서부터 읽는 순서와 반대다 |
| `useComponentExportOnlyModules` | 개발 중의 빠른 새로고침만을 위한 규칙이다. TanStack 의 라우트 파일은 컴포넌트와 `Route` 를 함께 둔다 |
| `noExcessiveLinesPerFile`, `noExcessiveLinesPerFunction` | 길이로 나누면 한 번만 부르는 조각이 생긴다. 복잡한 함수는 `noExcessiveCognitiveComplexity`(기본값 15)가 본다 |
| `noReactSpecificProps`, `noSolidDestructuredProps`, `useSolidForComponent` | Solid 의 규칙이다. React 의 `className` 같은 것을 막는다 |
| `noQwikUseVisibleTask`, `useQwikClasslist`, `useQwikLoaderLocation`, `useQwikMethodUsage`, `useQwikValidLexicalScope` | Qwik 의 규칙이다 |
| `noImgElement`, `noHeadElement` | Next 의 `<Image>` 와 `<Head>` 를 쓰라고 한다 |

없는 프레임워크는 묶음(`domains`)째 끈다. **`next`, `solid`, `qwik` 은 묶음으로 끄지 않는다.** React 와 함께 쓰는 규칙(`useHookAtTopLevel`, `useExhaustiveDependencies`, `useJsxKeyInIterable`, `noDuplicatedSpreadProps`)까지 조용히 꺼진다. 묶음을 바꾸면 `pnpm biome rage --linter` 의 켜진 규칙을 앞뒤로 비교한다. `test` 는 테스트에서만, `playwright` 는 브라우저 테스트(`**/e2e/**`)에서만 켠다.

### 일부에서만 끈 규칙

| 곳 | 규칙 | 이유 |
|---|---|---|
| 테스트, `**/e2e/**` | `noNonNullAssertion` | 없으면 그 줄에서 터지는 것이 곧 테스트의 실패다 |
| 테스트, `**/e2e/**` | `useTopLevelRegex` | 한 번 도는 코드라 빨라질 것이 없고, 찾는 글이 확인하는 줄에서 멀어진다 |
| 테스트 | `noEmptyBlockStatements` | 아무 일도 하지 않는 가짜 함수다 |
| 테스트, `**/e2e/**`, `*.config.ts`, `.githooks/`, `biome/` | `noNodejsModules` | Node 에서 돈다 |
| `*.config.ts`, `.githooks/`, `biome/` | `noProcessEnv` | 설정을 환경에서 읽는다 |
| `.githooks/`, `biome/` | `noConsole` | 출력이 화면이다 |
| `*.config.ts`, Convex 의 `schema.ts`·`http.ts`·`crons.ts` | `noDefaultExport` | 도구가 기본 내보내기를 읽는다 |
| `apps/editor/src/routes/` | `useFilenamingConvention` | TanStack Router 가 파일 이름을 주소로 읽는다(`books.$projectId.index.tsx`) |
| `apps/editor/src/styles.css` | `noHexColors` | 토큰의 값과 Google 이 정한 로그인 버튼의 색을 적는다. 토큰은 `docs/SCREENS.md` §2.1 의 표와 같은 모양으로 적어 견준다 |
| `apps/editor/src/ui/` | `noRestrictedImports` | Base UI 를 부르는 하나뿐인 곳이다(ADR-0027 결정 3) |
| `packages/*/src/index.ts` | `noBarrelFile`, `noReExportAll` | 패키지의 입구다. 안쪽 파일을 모아 내보내는 것이 하는 일이다 |

### 기본값으로 두어 zk-note 보다 엄격한 것

- `noConsole` 은 `console.error` 도 막는다. 원고는 민감 개인정보라 로그에 넣지 않는다(`docs/REQUIREMENTS.md`). Convex 는 `convex/log.ts`, 작업자는 `apps/worker/src/log.ts` 에서만 연다. 정해진 이름, 숫자, id, 우리가 정한 코드만 받는다(docs/ARCHITECTURE.md §13).
- `noAwaitInLoops`, `noInlineStyles`, `noNamespaceImport` 는 켜 둔다. 차례가 뜻인 반복이면 그 자리에 이유를 적는다.
- `useBaseline`, `noExcessiveClassesPerFile`, `useExhaustiveDependencies` 에 예외를 두지 않는다. `useNamingConvention` 은 밖에서 정해져 오는 객체와 타입의 키만 보지 않는다.

### 옵션을 준 규칙

- `useImportExtensions`: `.ts` 와 `.tsx` 는 `.js` 로 적는다. `forceJsExtensions` 는 `./app.css` 까지 `./app.js` 로 고쳐 쓰지 않는다. 패키지를 `tsc -b` 로 내보내면 import 의 확장자가 그대로 남는다. Convex 가 만든 파일도 `.js` 다.
- `noIncrementDecrement`: `for` 의 끝에 오는 `i++` 은 받는다.
- `useIterableCallbackReturn`: `forEach` 에 넘긴 함수가 값을 돌려주는 것도 막는다.
- `useConsistentTestIt`: `it` 으로 적는다. Playwright 에는 `it` 이 없어 `**/e2e/**` 에서는 `test` 로 적는다.
- `noRestrictedImports`: `@base-ui/react` 를 막는다. 화면은 `apps/editor/src/ui/` 의 부품을 쓴다(ADR-0027 결정 3).

### nursery

아직 다듬는 중인 규칙은 실수를 잡는 것만 골랐다. zk-note 의 목록에 `noUnsafeIframeSandbox` 와 나머지 Convex 규칙을 더했다. 앞의 것은 미리보기 iframe 의 격리(ADR-0013)를 지킨다. Convex 규칙은 아직 코드가 없어 처음부터 모두 지킬 수 있다.

- `useConvexAccessControl`: 공개 함수는 `assertOwnership` 같은 권한 확인을 불러야 한다. 이름이 맞는지만 보고, 확인이 옳은지는 보지 못한다.
- `noConvexProcessEnv`: 환경변수는 `convex.config.ts` 에 적고 `_generated/server` 의 `env` 로 읽는다. 그래서 zk-note 와 달리 `convex/` 에 `process.env` 를 열지 않는다.

`noConvexWrongRuntimeImports` 는 Convex 의 기본 실행 환경에서 `node:` 모듈을 부르는 것을 잡지 못한다. 그래서 `convex/` 에서도 `noNodejsModules` 를 켜 둔다. `"use node"` 파일은 맨 위에 `biome-ignore-all` 을 적는다.

## 커밋 훅

zk-note 의 ADR-0051 을 따른다. `pnpm install` 의 `prepare` 가 `.git/hooks/pre-commit` 에 한 줄만 넣고, 하는 일은 브랜치의 `.githooks/` 에 있다. 워크트리들이 훅 파일 하나를 함께 쓰므로 `.githooks/` 가 없는 브랜치에서는 그냥 지나간다. 이미 있던 훅은 그대로 돈다. 그 훅이 `"$0.chained"` 를 이어 부르는 것이면 `pre-commit.chained` 에 깐다. 실행 권한이 없는 훅은 꺼 둔 것이라 건드리지 않고 알린다. CI 와 `.git` 이 없는 곳에서는 아무것도 하지 않는다. Node 가 낮거나 설치하지 않은 곳에서는 알리고 지나간다.

훅은 인덱스를 임시 폴더에 풀어 스테이지한 것만 고친다. 고칠 수 없으면 커밋을 막고 아무것도 바꾸지 않는다. 이 레포는 패키지마다 `node_modules` 가 있어 모두 옮기고, pnpm 의 상대 링크를 그대로 둔다. 작업 폴더를 가리키는 링크로 바꾸면 Biome 이 타입을 읽지 못해 `noFloatingPromises` 가 조용히 덜 잡는다.

husky 는 `core.hooksPath` 를 바꿔 있던 비밀 값 검사를 멈추고, lint-staged 는 워크트리들이 함께 쓰는 stash 를 쓴다. 그래서 둘 다 쓰지 않는다.

## 받아들이는 대가

- Biome 을 올리면 새 규칙이 걸릴 수 있다. 버전을 고정했으므로(2.6.11) 올리는 PR 에서 함께 고치거나 위의 표에 적는다.
- 훅을 직접 쓴 스크립트로 갖는다. 실제로 커밋해 보는 테스트가 지킨다(`.githooks/commit-hook.test.ts`).
- 커밋마다 레포를 임시 폴더에 푼다. 다른 파일까지 보는 규칙이 CI 와 같게 돌아야 해서다.
