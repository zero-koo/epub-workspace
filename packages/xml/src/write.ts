import { XmlError } from "./error.js";
import { hasOnlyXmlChars, isNamespaceUri, isNcName } from "./names.js";
import {
  MAX_DEPTH,
  NS,
  PARSER_ERROR,
  XML_SPACE,
  type XmlAttribute,
  type XmlElement,
  type XmlNode,
} from "./tree.js";

/** 관례로 굳은 접두사. 접두사만 보고 읽는 리더 앱이 있어 지킨다. */
const PREFIXES: ReadonlyMap<string, string> = new Map([
  [NS.xml, "xml"],
  [NS.dc, "dc"],
  [NS.dcterms, "dcterms"],
  [NS.epub, "epub"],
  [NS.opf, "opf"],
  [NS.xlink, "xlink"],
  [NS.xsi, "xsi"],
]);

/** 요소에도 접두사를 붙이는 이름공간. 나머지 요소는 `xmlns` 로 기본 이름공간을 바꿔 적는다. */
const PREFIXED_ELEMENTS: ReadonlySet<string> = new Set([NS.xml, NS.dc, NS.dcterms, NS.epub]);

/** HTML 의 빈 요소. 나머지 XHTML 요소는 비었어도 닫는 태그를 쓴다. HTML 로 읽히면 `<p/>` 는 닫히지 않는다. */
const VOID_ELEMENTS: ReadonlySet<string> = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);

const TEXT_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\r": "&#13;" } as const;

const ATTRIBUTE_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
} as const;

// 주석과 처리 명령에는 이스케이프가 없다. 그대로 쓰면 다르게 읽히는 글은 받지 않는다.
const UNSAFE_COMMENT = /--|-$|\r/u;
const UNSAFE_INSTRUCTION = /\?>|^[ \t\n]|\r/u;
const RESERVED_TARGET = /^xml$/iu;

/** 언어 설정과 상관없는 순서. 브라우저와 서버에서 같아야 한다. */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : 1);

/** 파일로 쓸 XML. 속성의 순서와 글자를 트리에 있는 그대로 둔다. */
export function serializeDocument(root: XmlElement): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${write(root, {
    text: (value) => value,
    attributes: (written) => written,
  })}`;
}

/**
 * 같은 뜻이면 바이트까지 같은 정규형. 비교에만 쓴다.
 *
 * 속성을 이름 순서로 놓고 글과 속성값을 NFC 로 맞춘다. EPUB 은 NFC 로 같은 파일 이름을
 * 같은 이름으로 보므로 `href` 도 맞춘다.
 */
export function serializeCanonical(root: XmlElement): string {
  return write(root, {
    text: (value) => value.normalize("NFC"),
    attributes: (written) => written.toSorted(([a], [b]) => byCodeUnit(a, b)),
  });
}

type WrittenAttribute = readonly [qualifiedName: string, value: string];

interface Style {
  readonly text: (value: string) => string;
  readonly attributes: (written: WrittenAttribute[]) => WrittenAttribute[];
}

function write(root: XmlElement, style: Style): string {
  const prefixes = assignPrefixes(root);

  const writeNode = (node: XmlNode, defaultNs: string): string => {
    switch (node.kind) {
      case "element":
        return writeElement(node, defaultNs, "");
      case "text":
        return escapeText(style.text(node.text));
      case "comment":
        return writeComment(style.text(node.text));
      case "instruction":
        return writeInstruction(node.target, style.text(node.data));
    }
  };

  const writeAttribute = ({ ns, name, value }: XmlAttribute): WrittenAttribute => [
    ns === "" ? name : `${prefixes.get(ns)}:${name}`,
    style.text(value),
  ];

  const writeElement = (element: XmlElement, defaultNs: string, declarations: string): string => {
    const { ns, name, attributes, children } = element;
    const isPrefixed = PREFIXED_ELEMENTS.has(ns);
    const tag = isPrefixed ? `${prefixes.get(ns)}:${name}` : name;
    const innerNs = isPrefixed ? defaultNs : ns;
    const open = [
      `<${tag}`,
      innerNs === defaultNs ? "" : ` xmlns="${escapeAttribute(innerNs)}"`,
      declarations,
      ...style
        .attributes(attributes.map(writeAttribute))
        .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`),
    ].join("");
    if (children.length === 0 && (ns !== NS.xhtml || VOID_ELEMENTS.has(name))) {
      return `${open}/>`;
    }
    return `${open}>${children.map((child) => writeNode(child, innerNs)).join("")}</${tag}>`;
  };

  const prefixDeclarations = [...prefixes]
    .filter(([ns]) => ns !== NS.xml)
    .map(([ns, prefix]) => ` xmlns:${prefix}="${escapeAttribute(ns)}"`)
    .toSorted(byCodeUnit)
    .join("");
  return writeElement(root, "", prefixDeclarations);
}

/**
 * 쓰인 이름공간마다 접두사 하나를 정한다. 선언은 모두 루트에 모은다.
 * 모르는 이름공간은 URI 순서로 `ns1`, `ns2` 를 준다. 원래 접두사가 달라도 결과가 같다.
 */
function assignPrefixes(root: XmlElement): ReadonlyMap<string, string> {
  const used = new Set<string>();
  const visit = (element: XmlElement, depth: number) => {
    assertReadable(element, depth);
    if (PREFIXED_ELEMENTS.has(element.ns)) {
      used.add(element.ns);
    }
    for (const { ns } of element.attributes) {
      if (ns !== "") {
        used.add(ns);
      }
    }
    for (const child of element.children) {
      if (child.kind === "element") {
        visit(child, depth + 1);
      }
    }
  };
  visit(root, 1);

  const known = [...used].filter((ns) => PREFIXES.has(ns));
  const unknown = [...used].filter((ns) => !PREFIXES.has(ns)).toSorted(byCodeUnit);
  return new Map([
    ...known.map((ns): [string, string] => [ns, PREFIXES.get(ns) ?? ""]),
    ...unknown.map((ns, index): [string, string] => [ns, `ns${index + 1}`]),
  ]);
}

/** 쓴 것을 `parseXML` 이 되읽지 못할 요소를 막는다. */
function assertReadable({ ns, name, attributes }: XmlElement, depth: number) {
  const keys = new Set(attributes.map((attribute) => `${attribute.name} ${attribute.ns}`));
  const isReadable =
    depth <= MAX_DEPTH &&
    name !== PARSER_ERROR &&
    isWritableName(ns, name) &&
    keys.size === attributes.length &&
    attributes.every(isWritableAttribute);
  if (!isReadable) {
    throw new XmlError("unserializable");
  }
}

const isWritableName = (ns: string, name: string) =>
  isNcName(name) && ns !== NS.xmlns && isNamespaceUri(ns);

const isWritableAttribute = ({ ns, name, value }: XmlAttribute) =>
  isWritableName(ns, name) &&
  !(ns === "" && name === "xmlns") &&
  !(ns === NS.xml && name === "space" && !XML_SPACE.has(value));

function assertChars(text: string) {
  if (!hasOnlyXmlChars(text)) {
    throw new XmlError("unserializable");
  }
}

function escapeText(text: string): string {
  assertChars(text);
  return text.replaceAll(/[&<>\r]/gu, (char) => TEXT_ESCAPES[char as keyof typeof TEXT_ESCAPES]);
}

function escapeAttribute(value: string): string {
  assertChars(value);
  return value.replaceAll(
    /[&<"\t\n\r]/gu,
    (char) => ATTRIBUTE_ESCAPES[char as keyof typeof ATTRIBUTE_ESCAPES],
  );
}

function writeComment(text: string): string {
  assertChars(text);
  if (UNSAFE_COMMENT.test(text)) {
    throw new XmlError("unserializable");
  }
  return `<!--${text}-->`;
}

function writeInstruction(target: string, data: string): string {
  assertChars(data);
  if (!isNcName(target) || RESERVED_TARGET.test(target) || UNSAFE_INSTRUCTION.test(data)) {
    throw new XmlError("unserializable");
  }
  return data === "" ? `<?${target}?>` : `<?${target} ${data}?>`;
}
