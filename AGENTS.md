# AGENTS.md

epub-workspace 레포에서 에이전트가 참고하는 규약 파일. 이 레포는 온라인 EPUB 편집기의 Editor Core 하위 프로젝트다.

## 문서 지도

- `CONTEXT.md` — 도메인 용어집. 이름을 지을 때 먼저 본다.
- `docs/adr/` — 되돌리기 어려운 설계 결정과 그 이유.
- `docs/REQUIREMENTS.md` — 목표, 비목표, 사용자, 기능·비기능 요구사항, 정책 수치, 단계 요약, 열린 질문.
- `docs/ARCHITECTURE.md` — 모듈 구조, 데이터 모델, 흐름, 보안 경계, 테스트 전략, 관측, 알려진 부채.

## Agent skills

### Issue tracker

티켓은 zk-note 앱의 `epub-workspace` 프로젝트에서 MCP 로 관리하고 `epub-workspace#번호` 로 부른다. GitHub 이슈는 만들지 않는다. PR 은 GitHub(`zero-koo/epub-workspace`)에서 하며 triage 대상이 아니다. 자세한 내용은 `docs/agents/issue-tracker.md`.

### Triage labels

canonical 5개 역할(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`)을 앱의 태그로 쓴다. `wontfix` 만 태그 대신 `canceled` 상태로 나타낸다. 자세한 내용은 `docs/agents/triage-labels.md`.

### Domain docs

단일 컨텍스트 — 루트 `CONTEXT.md` 하나 + `docs/adr/`. 자세한 내용은 `docs/agents/domain.md`.
