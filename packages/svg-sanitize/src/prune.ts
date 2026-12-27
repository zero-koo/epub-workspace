import { attributeOf, NS, type XmlAttribute, type XmlElement, type XmlNode } from "@epub/xml";
import { assertAttributes } from "./limits.js";

/**
 * SVG 의 이름공간에 있는 것만 남긴다. 편집 프로그램이 남긴 요소, `<foreignObject>` 속의 HTML, 주석, 처리 명령이 빠진다.
 *
 * DOM 은 트리보다 무거워서 DOM 을 만들기 전에 줄인다.
 */
export function prune(element: XmlElement): XmlElement {
  assertAttributes(element);
  return {
    ...element,
    attributes: element.attributes.filter(isKept),
    children: element.children.flatMap((child): XmlNode[] => {
      if (child.kind === "element") {
        return child.ns === NS.svg && !needsExtension(child) ? [prune(child)] : [];
      }
      return child.kind === "text" ? [child] : [];
    }),
  };
}

const isKept = ({ ns, name }: XmlAttribute) =>
  ns === "" || (ns === NS.xlink && name === "href") || (ns === NS.xml && name !== "id");

/** 확장이 있어야 그리는 요소. 뷰어는 그리지 않지만 `requiredExtensions` 만 지우면 보이게 된다. */
const needsExtension = (element: XmlElement) =>
  attributeOf(element, "requiredExtensions") !== undefined;
