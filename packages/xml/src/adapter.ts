import { prepareSource } from "./source.js";
import type { XmlElement } from "./tree.js";
import { serializeCanonical, serializeDocument } from "./write.js";

export interface XmlAdapter {
  /** 문서의 루트 요소를 준다. 읽을 수 없으면 `XmlError` 를 던진다. */
  readonly parseXML: (source: string) => XmlElement;
  /** XML 선언을 붙여 쓴다. 트리에 XML 로 쓸 수 없는 것이 있으면 `XmlError` 를 던진다. */
  readonly serializeXML: (root: XmlElement) => string;
  /** 뜻이 같은 두 문서를 같은 글로 만든다. 비교에만 쓴다. */
  readonly canonicalizeXHTML: (source: string) => string;
}

/** 어댑터마다 다른 것은 파서뿐이다. `parse` 는 DTD 와 이름 엔티티가 없는 글을 받고, 실패를 `XmlError` 로 던진다. */
export function createAdapter(parse: (prepared: string) => XmlElement): XmlAdapter {
  const parseDocument = (source: string) => parse(prepareSource(source));
  return {
    parseXML: parseDocument,
    serializeXML: serializeDocument,
    canonicalizeXHTML: (source) => serializeCanonical(parseDocument(source)),
  };
}
