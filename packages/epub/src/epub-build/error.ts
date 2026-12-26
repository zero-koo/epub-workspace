export type BuildErrorCode =
  /** 책에 챕터가 없다. EPUB 은 빈 스파인을 허락하지 않는다. */
  | "no-chapters"
  /** 본문이 가리키는 이미지가 책의 에셋에 없다. `chapter` 에 있다. */
  | "missing-image"
  /** `coverId` 가 가리키는 이미지가 책의 에셋에 없다. */
  | "missing-cover"
  /** 목차가 책에 없는 챕터를 가리킨다. */
  | "missing-chapter"
  /** 언어가 BCP 47 태그가 아니다. */
  | "invalid-language"
  /** 이미지도 폰트도 아니거나, 편집기가 받지 않는 형식의 에셋이 있다. */
  | "unsupported-asset";

/** 제목, 본문, 에셋의 id 는 원고의 일부라 담지 않는다. */
export class BuildError extends Error {
  readonly code: BuildErrorCode;
  /** 문제가 있는 챕터의 `chapters` 번호. */
  readonly chapter: number | undefined;

  constructor(code: BuildErrorCode, chapter?: number) {
    super(`EPUB: ${code}`);
    this.name = "BuildError";
    this.code = code;
    this.chapter = chapter;
  }
}
