import type { XmlElement } from "@epub/xml";

/** 자신과 자손 요소를 문서 순서로 준다. */
export function elementsOf(root: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  const visit = (element: XmlElement) => {
    found.push(element);
    for (const child of element.children) {
      if (child.kind === "element") {
        visit(child);
      }
    }
  };
  visit(root);
  return found;
}
