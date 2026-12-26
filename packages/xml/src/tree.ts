/**
 * 두 어댑터가 함께 쓰는 XML 트리.
 *
 * - 이름공간은 URI 로만 적는다. 접두사는 문서마다 달라 뜻이 없고, 쓸 때 다시 붙인다.
 * - 이웃한 글과 CDATA 는 `text` 하나로 합친다. 읽는 쪽이 둘을 구별할 일이 없다.
 * - 루트 밖의 주석, 처리 명령, XML 선언, DOCTYPE 은 담지 않는다.
 */
export interface XmlElement {
  readonly kind: "element";
  /** 이름공간 URI. 없으면 빈 글자다. */
  readonly ns: string;
  /** 접두사를 뺀 이름. */
  readonly name: string;
  /** 문서에 적힌 순서. `xmlns` 선언은 들어 있지 않다. */
  readonly attributes: readonly XmlAttribute[];
  readonly children: readonly XmlNode[];
}

export interface XmlAttribute {
  readonly ns: string;
  readonly name: string;
  readonly value: string;
}

export interface XmlText {
  readonly kind: "text";
  readonly text: string;
}

export interface XmlComment {
  readonly kind: "comment";
  readonly text: string;
}

export interface XmlInstruction {
  readonly kind: "instruction";
  readonly target: string;
  readonly data: string;
}

export type XmlNode = XmlElement | XmlText | XmlComment | XmlInstruction;

/** 요소가 겹칠 수 있는 깊이. 두 파서의 재귀 한계보다 훨씬 얕게 두어 같은 입력에서 같이 멈춘다. */
export const MAX_DEPTH = 256;

/** 브라우저는 파싱에 실패하면 예외 대신 이 이름의 요소를 끼워 넣는다. 진짜와 가릴 수 없어 읽지도 쓰지도 않는다. */
export const PARSER_ERROR = "parsererror";

/** `xml:space` 가 가질 수 있는 값. */
export const XML_SPACE: ReadonlySet<string> = new Set(["default", "preserve"]);

export const NS = {
  xhtml: "http://www.w3.org/1999/xhtml",
  epub: "http://www.idpf.org/2007/ops",
  opf: "http://www.idpf.org/2007/opf",
  ncx: "http://www.daisy.org/z3986/2005/ncx/",
  dc: "http://purl.org/dc/elements/1.1/",
  dcterms: "http://purl.org/dc/terms/",
  svg: "http://www.w3.org/2000/svg",
  xlink: "http://www.w3.org/1999/xlink",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
  xml: "http://www.w3.org/XML/1998/namespace",
  xmlns: "http://www.w3.org/2000/xmlns/",
} as const;

export function attributeOf(element: XmlElement, name: string, ns = ""): string | undefined {
  return element.attributes.find((attribute) => attribute.name === name && attribute.ns === ns)
    ?.value;
}

export function childElements(element: XmlElement): XmlElement[] {
  return element.children.filter((child) => child.kind === "element");
}

/** 자손의 글을 순서대로 이은 것. 주석과 처리 명령은 빠진다. */
export function textOf(node: XmlNode): string {
  if (node.kind === "element") {
    return node.children.map(textOf).join("");
  }
  return node.kind === "text" ? node.text : "";
}
