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

/** 작업자만 듣는 오류 코드를 던지는 파일마다 적는다. 화면은 문구를 두지 않는다(docs/SCREENS.md §16). */
export const workerErrorCodes: Readonly<Record<string, readonly string[]>> = {
  "exportJob.ts": ["validation-not-started", "validation-skipped", "file-size-mismatch"],
  "importJob.ts": [
    "invalid-job-arguments",
    "wrong-import-step",
    "too-many-chapters",
    "chapter-batch-too-large",
  ],
  "jobAccess.ts": ["invalid-job-token", "job-deadline-exceeded"],
  // 가져온 목차를 저장할 때만 던진다.
  "lib/toc.ts": ["invalid-toc", "toc-too-large"],
  "lib/unloggedArgs.ts": ["invalid-job-arguments"],
};

/** 글자로 적지 않은 오류 코드가 될 수 있는 값. */
export const computedErrorCodes: Readonly<Record<string, readonly string[]>> = {
  "exports.ts: `missing-${field}`": ["missing-title", "missing-language"],
  "lib/unloggedArgs.ts: code": ["invalid-arguments", "invalid-job-arguments"],
  // `ChapterErrorCode` 다. `PublicErrorCode` 가 그 타입을 그대로 담는다.
  "lib/chapterBody.ts: error.code": [],
  // 작업자가 보낸 챕터를 저장하다 난 오류를 작업자에게 다시 던진다.
  "importJob.ts: error.data.code": [],
};
