import type { XmlElement } from "@epub/xml";

/** 자신과 자손 요소를 문서 순서로 준다. */
export function* elementsOf(element: XmlElement): Generator<XmlElement> {
  yield element;
  for (const child of element.children) {
    if (child.kind === "element") {
      yield* elementsOf(child);
    }
  }
}
