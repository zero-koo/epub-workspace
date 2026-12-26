export type OpfErrorCode =
  /** 패키지 문서가 아니거나 꼭 있어야 할 요소나 속성이 없다. */
  | "malformed"
  /** 매니페스트가 책 밖의 주소를 가리키거나 `remote-resources` 를 선언했다. */
  | "remote-resource"
  /** 매니페스트가 아카이브 밖을 가리킨다. */
  | "unsafe-path"
  /** 쓸 스파인, 표지, 목차 문서가 매니페스트에 없다. */
  | "unknown-item"
  /** 쓸 매니페스트나 스파인에 같은 파일이 두 번 있다. */
  | "duplicate-item"
  /** 쓸 책에 제목이 없다. */
  | "missing-title"
  /** 쓸 책에 언어가 없다. */
  | "missing-language";

/** 경로와 메타데이터는 원고의 일부라 담지 않는다. */
export class OpfError extends Error {
  readonly code: OpfErrorCode;

  constructor(code: OpfErrorCode) {
    super(`OPF: ${code}`);
    this.name = "OpfError";
    this.code = code;
  }
}
