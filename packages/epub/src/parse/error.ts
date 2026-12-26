export type EpubErrorCode =
  /** 파일이 압축 업로드 상한(docs/REQUIREMENTS.md §7.2)보다 크다. */
  | "file-too-large"
  /** `mimetype` 이 없거나 EPUB 이 아니라고 적혀 있다. */
  | "not-epub"
  /** `container.xml` 이 없거나 가리키는 패키지 문서가 없다. */
  | "bad-container"
  /** 폰트 난독화가 아닌 방식으로 암호화했다(ADR-0016). */
  | "drm-protected"
  /** 세로쓰기 책이다. */
  | "vertical-writing"
  /** 패키지 문서나 `META-INF` 의 문서가 `MAX_DOCUMENT_BYTES` 보다 크다. */
  | "document-too-large"
  /** 챕터를 모두 더한 본문이 상한(docs/REQUIREMENTS.md §7.2)을 넘는다. */
  | "text-too-large"
  /** 챕터가 모두 상한(docs/REQUIREMENTS.md §7.2)을 넘는다. 문서를 나누면 읽을 수 있다. */
  | "chapters-too-large"
  /** 읽을 수 있는 챕터가 하나도 없다. */
  | "no-chapters";

/** 책 전체를 가져올 수 없다. 경로와 내용은 원고의 일부라 담지 않는다. */
export class EpubError extends Error {
  readonly code: EpubErrorCode;

  constructor(code: EpubErrorCode) {
    super(`EPUB: ${code}`);
    this.name = "EpubError";
    this.code = code;
  }
}
