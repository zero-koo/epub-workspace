/** 감사 테스트(audit.test.ts)의 예외. 여기 말고는 두지 않는다(ADR-0019). */

/**
 * 공개 함수를 만드는 래퍼를 선언하는 파일. 이 파일만 `_generated/server` 의 `query`, `mutation`, `action`,
 * `httpAction` 을 가져온다. 경로는 `convex/` 에서 센다.
 */
export const wrapperFiles: readonly string[] = ["owner.ts"];

/** 래퍼를 거치지 않는 공개 함수. `파일:이름` 으로 적고, 옆에 이유를 적는다. */
export const unwrappedFunctions: readonly string[] = [];
