import {
  attributeOf,
  NS,
  textOf,
  type XmlAttribute,
  type XmlElement,
  type XmlNode,
} from "@epub/xml";
import { assertAttributes, isDataAddress } from "./limits.js";

/**
 * SVG 의 이름공간에 있는 것만 남긴다. 편집 프로그램이 남긴 요소, `<foreignObject>` 속의 HTML, 주석, 처리 명령이 빠진다.
 *
 * DOM 은 트리보다 무거워서 DOM 을 만들기 전에 줄인다.
 */
export function prune(element: XmlElement): XmlElement {
  assertAttributes(element);
  return {
    ...element,
    attributes: element.attributes.filter(isKept).map(tightenAddress),
    // 설명 속의 요소는 epubcheck 오류(`RSC-005`)다.
    children: DESCRIPTIONS.has(element.name)
      ? describe(element)
      : element.children.flatMap((child): XmlNode[] => {
          if (child.kind === "element") {
            return child.ns === NS.svg && !needsExtension(child) ? [prune(child)] : [];
          }
          return child.kind === "text" ? [child] : [];
        }),
  };
}

const DESCRIPTIONS: ReadonlySet<string> = new Set(["title", "desc"]);

function describe(element: XmlElement): XmlNode[] {
  const text = textOf(element);
  return text === "" ? [] : [{ kind: "text", text }];
}

const SPACES = /\s+/gu;

/** 바로 넣은 그림의 줄바꿈처럼 뜻이 없는 빈칸을 뺀다. */
const tightenAddress = (attribute: XmlAttribute): XmlAttribute =>
  attribute.name === "href" && isDataAddress(attribute.value)
    ? { ...attribute, value: attribute.value.replaceAll(SPACES, "") }
    : attribute;

const isKept = ({ ns, name }: XmlAttribute) =>
  ns === "" || (ns === NS.xlink && name === "href") || (ns === NS.xml && name !== "id");

/** 확장이 있어야 그리는 요소. 뷰어는 그리지 않지만 `requiredExtensions` 만 지우면 보이게 된다. */
const needsExtension = (element: XmlElement) =>
  attributeOf(element, "requiredExtensions") !== undefined;
