import { NS, type XmlElement, type XmlNode } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import createPurifier, { type Config, type DOMPurify } from "dompurify";
import { JSDOM } from "jsdom";

const CONFIG: Config & { IN_PLACE: true } = {
  USE_PROFILES: { svg: true, svgFilters: true },
  // 주소는 references.ts 가 문서 안의 것만 남긴다.
  ADD_TAGS: ["use"],
  // DOMPurify 의 목록에 빠졌지만 보이는 모습을 바꾸는 속성.
  ADD_ATTR: [
    "fr",
    "glyph-orientation-vertical",
    "limitingconeangle",
    "pointsatx",
    "pointsaty",
    "pointsatz",
    "side",
    "unicode-bidi",
    "xml:lang",
  ],
  // 콜론이 있으면 주소로 보고 지우는데, 주소가 아니라 이름이나 숫자인 속성.
  ADD_URI_SAFE_ATTR: ["d", "font-family", "in", "in2", "points", "result"],
  // 남겨 두면 스크립트 없이도 주소와 모습을 바꾼다. `animate` 와 `set` 은 DOMPurify 가 이미 뺀다.
  FORBID_TAGS: ["animatecolor", "animatemotion", "animatetransform", "mpath", "metadata"],
  // SVG 는 모르는 요소의 자식을 그리지 않는다. 꺼내 놓으면 안 보이던 것이 보인다.
  KEEP_CONTENT: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
  // 켜면 `title` 이나 `body` 같은 `id` 를 지워 그것을 가리키는 그라디언트가 끊어진다. 정화한 SVG 는 스크립트와 같은 문서에 놓이지 않는다.
  SANITIZE_DOM: false,
  IN_PLACE: true,
};

interface Purifier {
  purify: DOMPurify;
  parser: DOMParser;
}

let purifier: Purifier | undefined;

/** jsdom 의 창은 만드는 데 오래 걸려 처음 쓸 때 하나만 만든다. 스크립트를 돌리거나 주소를 불러오는 설정은 켜지 않는다. */
function openPurifier(): Purifier {
  if (!purifier) {
    const { window } = new JSDOM("");
    purifier = { purify: createPurifier(window), parser: new window.DOMParser() };
  }
  return purifier;
}

/** 요소와 속성을 DOMPurify 의 허용 목록으로 거른다. */
export function purify(root: XmlElement): XmlElement {
  const { purify: domPurify, parser } = openPurifier();
  const { documentElement } = parser.parseFromString(
    nodeXmlAdapter.serializeXML(root),
    "image/svg+xml",
  );
  domPurify.sanitize(documentElement, CONFIG);
  // DOMPurify 는 뺀 노드를 다음에 부를 때까지 들고 있다.
  domPurify.removed = [];
  return readElement(documentElement);
}

const readElement = (element: Element): XmlElement => ({
  kind: "element",
  ns: element.namespaceURI ?? "",
  name: element.localName,
  attributes: Array.from(element.attributes)
    .filter(({ namespaceURI }) => namespaceURI !== NS.xmlns)
    .map(({ namespaceURI, localName, value }) => ({
      ns: namespaceURI ?? "",
      name: localName,
      value,
    })),
  children: Array.from(element.childNodes).flatMap(readNode),
});

function readNode(node: ChildNode): XmlNode[] {
  if (node.nodeType === node.ELEMENT_NODE) {
    return [readElement(node as Element)];
  }
  return node.nodeType === node.TEXT_NODE ? [{ kind: "text", text: (node as Text).data }] : [];
}
