export type ChapterErrorCode =
  // 문서 전체
  | "invalid-json"
  | "body-too-large"
  | "text-too-long"
  | "too-deep"
  // 스키마
  | "invalid-node"
  | "unknown-node"
  | "unknown-mark"
  | "unknown-attribute"
  | "invalid-attribute"
  | "invalid-content"
  | "conflicting-marks"
  // 값
  | "lone-surrogate"
  | "forbidden-link"
  | "duplicate-footnote"
  | "footnote-not-found"
  // 스키마 버전
  | "newer-schema-version"
  | "invalid-schema-version";

/** 로그에 남아도 되게 원고를 담지 않는다. 문서에서 온 이름과 값은 코드에도 자리에도 넣지 않는다. */
export class ChapterError extends Error {
  override readonly name = "ChapterError";
  readonly code: ChapterErrorCode;
  /** 문제가 있는 노드까지 `content` 를 따라간 번호. 문서 전체의 문제면 비어 있다. */
  readonly path: readonly number[];

  constructor(code: ChapterErrorCode, path: readonly number[] = []) {
    super(code);
    this.code = code;
    this.path = path;
  }
}
