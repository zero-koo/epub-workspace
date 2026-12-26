export type XmlErrorCode =
  /** 형식이 깨졌다. 이름공간 규칙을 어겼거나 `MAX_DEPTH` 보다 깊은 것도 포함한다. */
  | "malformed"
  /** 내부 서브셋이 있거나 모르는 DTD 를 가리키는 DOCTYPE 이다. */
  | "doctype"
  /** XHTML 이 정하지 않은 이름 엔티티다. */
  | "entity"
  /** XML 로 쓸 수 없는 글자나 이름이 트리에 있다. */
  | "unserializable";

/** 원고가 로그로 새지 않도록 종류만 담는다. 파서의 오류는 원고를 인용하므로 `cause` 로 붙이지 않는다. */
export class XmlError extends Error {
  readonly code: XmlErrorCode;

  constructor(code: XmlErrorCode) {
    super(`XML 을 다룰 수 없다: ${code}`);
    this.name = "XmlError";
    this.code = code;
  }
}
