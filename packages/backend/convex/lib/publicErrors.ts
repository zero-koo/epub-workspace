import type { ChapterErrorCode } from "@epub/chapter";

/**
 * 공개 함수가 `ConvexError` 의 `code` 로 던지는 값. 본문 검사의 코드는 `ChapterErrorCode` 에 있다. `convex/` 에서 던지는
 * 코드가 여기 없으면 감사 테스트가 막는다. 작업자만 듣는 코드는 `tests/audit-exceptions.ts` 에 적는다.
 */
export const PUBLIC_ERROR_CODES = [
  "unauthenticated",
  "not-found",
  "invalid-arguments",
  // 책과 챕터
  "project-limit-reached",
  "field-too-long",
  "too-many-items",
  "chapter-moved",
  "toc-full",
  "memo-too-long",
  "invalid-cover",
  "too-many-images",
  "image-not-found",
  // 상용구
  "clip-limit-reached",
  "clip-too-long",
  "clip-has-image",
  // 파일
  "invalid-file-size",
  "file-type-not-allowed",
  "file-too-large",
  "file-quota-exceeded",
  "file-not-uploaded",
  "file-not-reserved",
  "file-repeated",
  "too-many-files",
  "too-many-assets",
  "not-a-font",
  // 가져오기와 내보내기의 시작
  "invalid-request-key",
  "import-limit-reached",
  "missing-title",
  "missing-language",
  "no-chapters",
  "export-too-large",
  "export-limit-reached",
  "export-file-gone",
] as const;

/**
 * 화면이 코드를 문구로 바꾸는 표의 키(docs/SCREENS.md §16).
 *
 * 던지지 않고 답으로 주는 이유는 여기 없다. `assets.register` 의 것은 `Registration` 에, 가져오기와 내보내기가 실패한
 * 이유는 그 행의 `error` 에 있다.
 */
export type PublicErrorCode = (typeof PUBLIC_ERROR_CODES)[number] | ChapterErrorCode;
