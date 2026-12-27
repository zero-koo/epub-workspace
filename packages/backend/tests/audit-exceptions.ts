/** 감사 테스트가 이름으로 봐주는 것(ADR-0019). 규칙마다 정해진 파일은 audit.ts 에 있다. */

/**
 * 공개 함수를 만드는 래퍼를 선언하는 파일. 이 파일들만 `_generated/server` 의 `query`, `mutation`, `action`,
 * `httpAction` 을 가져온다. 경로는 `convex/` 에서 센다.
 */
export const wrapperFiles: readonly string[] = ["jobAccess.ts", "owner.ts"];

/**
 * Convex Auth 가 만든 함수. 로그인하기 전이나 토큰이 끝난 뒤에 돈다(ADR-0022).
 *
 * 인자는 Convex 가 검사하므로 어긋나면 로그에 남는다. 원고와 책 제목은 받지 않는다.
 */
export const checkedByConvex: readonly string[] = [
  "auth:startSignInWithGoogle",
  "auth:completeSignInWithGoogle",
  "auth:refreshSession",
  "auth:signOut",
  "auth:isAuthenticated",
];

/** 래퍼를 거치지 않는 공개 함수. `파일:이름` 으로 적고, 옆에 이유를 적는다. */
export const unwrappedFunctions: readonly string[] = [
  ...checkedByConvex,
  // 로그아웃일 때 예외 대신 `null` 을 돌려준다.
  "users:me",
];
