# ADR-0022 — 로그인은 Convex Auth v2 로 하고 Google 하나로 시작한다

- **상태**: 수용됨 (ADR-0009 를 대체한다)
- **날짜**: 2026-12-26
- **관련**: ADR-0019 · `docs/ARCHITECTURE.md` §3 · zk-note ADR-0007

## 맥락

ADR-0009 는 공급자를 Auth 하위 프로젝트에 맡기고 Editor Core 는 `current_user_id()` 만 가정했다. Postgres 에서는 그 자리에 어떤 공급자든 끼울 수 있었다. Convex 에서는 배포가 믿을 토큰 발급자를 등록해야 신원이 생긴다. 로그인 화면이 붙는 Phase 4 전에 고르지 않으면 실제 신원으로 확인할 수 없다.

2026-12-26 에 확인한 사실은 다음과 같다.

- Convex 는 새 프로젝트에 Convex Auth 를 권한다. 안정판은 v2 이고 v1 은 보안 수정만 받는다([Convex Auth](https://docs.convex.dev/auth/convex-auth)).
- v2 는 비밀번호, 매직 링크, 패스키, OAuth(Apple, Google, GitHub, Discord)를 준다. 카카오와 네이버는 없다.
- v2 는 React SPA 와 Next.js 를 공식으로 지원한다. TanStack Start 의 서버 렌더링 지원은 적혀 있지 않다. 다만 TanStack Start 문서는 클라이언트 쪽 인증이 React 와 같게 동작한다고 적는다([TanStack Start](https://docs.convex.dev/client/tanstack/tanstack-start)).
- zk-note 는 v1(`0.0.95`)을 쓴다. v1 에서 v2 로 옮기는 도구는 아직 없다.

## 결정

**Convex Auth v2 를 쓴다.** zk-note 의 버전을 따르지 않는다. 편집기는 로그인 상태를 클라이언트에서만 다루고 서버 렌더링으로 작가의 데이터를 읽지 않는다.

**로그인 수단은 Google 하나로 시작한다.** 오너 위임에 따라 봇이 정했다(2026-12-26). 비밀번호 재설정과 메일 발송을 만들지 않아도 되고 zk-note 에서 해 본 길이다.

Auth 하위 프로젝트에는 가입 정책, 계정 설정, 계정 삭제가 남는다.

## 근거

- 신원을 읽는 곳이 소유자 module 하나라(ADR-0019) 공급자를 바꿔도 거기만 바뀐다. ADR-0009 가 지키려던 것은 유지된다.
- 외부 인증 서비스와 그 비용이 없다.
- 새로 시작하는 프로젝트가 보안 수정만 받는 v1 을 고를 이유가 없다.

## 고려한 대안

| 대안 | 버린 이유 |
|---|---|
| 계속 열어 둠 | 신원 없이는 소유자 확인을 테스트 밖에서 확인할 수 없다 |
| Convex Auth v1 | zk-note 코드를 그대로 쓸 수 있지만 곧 옮겨야 하고 옮기는 도구가 없다 |
| Clerk 등 외부 서비스 | 카카오·네이버나 기업용 로그인이 필요해지면 다시 본다. 지금은 계정과 비용만 는다 |

## 받아들이는 대가

- zk-note 의 인증 코드는 그대로 옮길 수 없다. 가져오는 것은 소유자 module 의 구조다.
- Google OAuth 클라이언트는 사람이 만들어야 한다. 그때까지 백엔드는 `convex-test` 에서 Google 의 응답을 흉내 내 확인한다.
- Google 컴포넌트의 `CLIENT_ID` 와 `CLIENT_SECRET` 은 필수이고, Convex 는 거기에 선택 변수를 잇는 배포를 거절한다(2026-12-26, 2.1.0 에서 확인). 그래서 `convex.config.ts` 는 값이 있는 배포에서만 두 변수를 필수로 적는다. 처음 넣은 뒤에는 한 번 더 배포해야 하고, 그 뒤로 바꾼 값은 바로 쓰인다. 한 번 배포하면 두 변수를 지울 수 없다. 값이 있는 배포로 `_generated/server.d.ts` 를 만들면 두 변수의 타입이 `string` 이 된다. 커밋하는 것은 값이 없는 로컬 배포로 만든다.
- 브라우저 테스트와 `verify-live.ts` 는 인증 컴포넌트의 내부 함수(`_internal_dangerous_signIn`)에 기댄다. 브라우저 테스트와 로그아웃(`apps/editor/src/auth/leaving.ts`)은 토큰을 두는 `localStorage` 열쇠와 갱신할 때 쥐는 Web Lock 의 이름에도 기댄다. 공개된 약속이 아니라서 Convex Auth 를 올리면 함께 고쳐야 할 수 있다.
- Convex Auth v2 는 계정에 Google 의 계정 id 만 남기고 이메일은 남기지 않는다. 콜백을 받은 뒤 끝내지 않은 로그인은 암호화한 프로필이 컴포넌트에 남는다. 열쇠가 되는 일회용 코드는 저장하지 않아 데이터베이스만으로는 읽을 수 없다. 이메일이 필요해지면 로그인할 때마다 받는 프로필에서 따로 저장해야 한다.

## 이 결정을 뒤집어야 할 신호

- 카카오·네이버 로그인이 출시 조건이 되는 경우.
- 서버 렌더링으로 작가의 데이터를 그려야 하는 경우.
