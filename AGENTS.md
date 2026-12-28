# AGENTS.md

epub-workspace 레포에서 에이전트가 참고하는 규약 파일. 이 레포는 온라인 EPUB 편집기의 Editor Core 하위 프로젝트다.

## 문서 지도

- `CONTEXT.md` — 도메인 용어집. 이름을 지을 때 먼저 본다.
- `docs/adr/` — 되돌리기 어려운 설계 결정과 그 이유.
- `docs/REQUIREMENTS.md` — 목표, 비목표, 사용자, 기능·비기능 요구사항, 정책 수치, 단계 요약, 열린 질문.
- `docs/SCREENS.md` — 화면의 배치, 상태, 문구, 색 토큰, 키보드 동작.
- `docs/ARCHITECTURE.md` — 모듈 구조, 데이터 모델, 흐름, 보안 경계, 테스트 전략, 관측, 알려진 부채.
- `RELEASE_CHECKLIST.md` — 운영에서 사람이 확인하는 것과 그 결과.

## 포맷과 린트

Biome 이 본다. 안정된 규칙은 모두 켜져 있고, 끈 규칙과 이유는 ADR-0024 의 표에 있다. 규칙을 끄거나 옵션을 바꾸면 그 표에도 적는다. 「걸리는 곳이 많다」는 이유가 되지 않는다.

- `pnpm format` 은 포맷과 import 순서를 고친다. `pnpm format:check` 는 검사만 한다.
- `pnpm lint` 는 정보 등급까지 실패로 본다.
- 커밋 훅이 스테이지한 파일을 포맷하고 린트한다. `pnpm install` 이 깔고, 이미 설치한 곳에서는 `pnpm run prepare` 로 깐다. 막히면 고치고 다시 커밋한다. `--no-verify` 는 비밀 값 검사까지 건너뛰니 쓰지 않는다.
- 규칙을 어겨야 하면 바로 윗줄에 `// biome-ignore <규칙>: <이유>` 를 적는다. 파일 전체에서 이유가 같으면 맨 위에 `// biome-ignore-all <규칙>: <이유>` 하나로 적는다. Convex 의 `"use node"` 파일은 `lint/correctness/noNodejsModules` 를 이렇게 연다.
- 상대 경로로 `.ts`, `.tsx` 를 import 할 때는 `.js` 로 적는다(`./ids.js`). CSS 같은 다른 파일은 제 확장자를 적는다.

## CI 가 돌리는 것

`.github/workflows/ci.yml` 의 job 과 로컬에서 같은 것을 돌리는 명령이다.

| job | 명령 |
|---|---|
| 린트와 타입 검사 | `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm --filter @epub/fixtures check-licenses` |
| 테스트 | `pnpm test`. 커밋 훅의 테스트(`pnpm test:hooks`)가 들어 있다. 먼저 `pnpm --filter @epub/epub-validate toolchain` 으로 epubcheck 와 JRE 를 한 번 받는다 |
| 브라우저 | `pnpm -r run test:browser`. 편집기와 미리보기의 것이 함께 돈다. 로컬에서는 고친 화면의 것만 돌린다(`pnpm --filter @epub/editor test:browser <파일 이름>`) |
| 성능 예산 | `pnpm --filter @epub/fixtures test:performance`(내보내기), `pnpm --filter @epub/editor test:performance`(타이핑과 미리보기). `PERFORMANCE_BASE` 를 주지 않으면 예산만 본다 |

「성능 라벨」 job 은 느려진 PR 에 `perf-regression` 라벨을 달고, 다시 빨라지면 뗀다.

## 브라우저 테스트

로컬에서는 chromium 만 돈다. macOS 의 WebKit 은 켜지고 꺼질 때마다 Dock 에 아이콘이 깜빡여 쓰는 사람을 방해하므로 CI 에 맡긴다. WebKit 에서만 나는 문제를 직접 봐야 할 때만 그 테스트 하나를 `E2E_WEBKIT=1` 과 `--project=webkit` 으로 돌린다. 방법은 `apps/editor/e2e/README.md` 에 있다.

## Agent skills

### Issue tracker

티켓은 zk-note 앱의 `epub-workspace` 프로젝트에서 MCP 로 관리하고 `epub-workspace#번호` 로 부른다. GitHub 이슈는 만들지 않는다. PR 은 GitHub(`zero-koo/epub-workspace`)에서 하며 triage 대상이 아니다. 자세한 내용은 `docs/agents/issue-tracker.md`.

### Triage labels

canonical 5개 역할(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`)을 앱의 태그로 쓴다. `wontfix` 만 태그 대신 `canceled` 상태로 나타낸다. 자세한 내용은 `docs/agents/triage-labels.md`.

### Domain docs

단일 컨텍스트 — 루트 `CONTEXT.md` 하나 + `docs/adr/`. 자세한 내용은 `docs/agents/domain.md`.
