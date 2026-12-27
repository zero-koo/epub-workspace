import type { XmlErrorCode } from "@epub/xml";

export type SvgErrorCode =
  | XmlErrorCode
  /** 정화하기 전이나 뒤의 크기가 `MAX_SVG_BYTES` 를 넘는다. */
  | "too-large"
  /** 크기는 상한 안이지만 요소, 속성, 스타일, `<use>` 의 복제가 너무 많다. */
  | "too-complex"
  /** XML 이지만 루트가 SVG 의 `<svg>` 가 아니다. */
  | "not-svg"
  /** 정화하다가 뜻밖의 오류가 났다. */
  | "failed";

/** 그림의 글이 로그로 새지 않도록 종류만 담는다. 원래 오류는 원본을 인용할 수 있어 `cause` 로 붙이지 않는다. */
export class SvgError extends Error {
  readonly code: SvgErrorCode;

  constructor(code: SvgErrorCode) {
    super(`SVG 를 정화할 수 없다: ${code}`);
    this.name = "SvgError";
    this.code = code;
  }
}
