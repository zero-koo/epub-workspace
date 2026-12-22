# ADR-0009 — Editor Core 는 인증 공급자를 고르지 않는다

- **상태**: 대체됨(ADR-0022)
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §3 · §15 #15 · `docs/REQUIREMENTS.md` §9

## 맥락

편집기는 로그인한 작가가 있어야 동작한다. 그러나 가입, 로그인, 세션 수명, 사용자 수명주기는 Auth 하위 프로젝트가 따로 설계한다. Editor Core 설계 단계에서 공급자를 정하면 Auth 의 선택지를 미리 좁히고, Editor Core 코드가 그 공급자의 SDK 에 묶인다.

## 결정

**Editor Core 는 공급자를 고르지 않는다.** 경계는 둘뿐이다.

- 인증된 세션이 모든 서버 함수에 안정적인 `current_user_id`(UUID)를 주고, 요청마다 Postgres 설정 `app.current_user_id` 로 노출한다. 작가의 `users` 행은 편집기 엔드포인트에 닿기 전에 있다.
- Editor Core 코드는 `current_user_id()` 와 `assertOwnership(user_id, project_id)` 만 부른다.

공급자는 Auth 하위 프로젝트가 Vercel Marketplace 인증 통합(예: Clerk) 가운데서 고른다. 그 전까지 테스트는 `app.current_user_id` 를 픽스처 UUID 로 설정하는 shim(`withSession`)을 쓴다.

## 근거

- 두 하위 프로젝트가 서로를 기다리지 않는다.
- 공급자를 바꿔도 Editor Core 는 바뀌지 않는다.

## 받아들이는 대가

- Phase 1~3 은 실제 로그인 없이 shim 으로 검증한다. 공급자가 붙을 때 세션→`app.current_user_id` 배선을 따로 검증해야 한다.
- 계정 삭제 흐름(알려진 부채 D10)은 Auth 가 들어올 때까지 설계할 수 없다.
