import { XmlError } from "./error.js";
import { isNcName } from "./names.js";
import {
  MAX_DEPTH,
  NS,
  type XmlAttribute,
  type XmlComment,
  type XmlElement,
  type XmlInstruction,
  type XmlNode,
  type XmlText,
} from "./tree.js";

/** 파서의 노드 하나를 읽은 것. 이름은 문서에 적힌 그대로이고 자식은 파서의 노드다. */
export type ParsedNode<Node> = ParsedElement<Node> | XmlText | XmlComment | XmlInstruction;

export interface ParsedElement<Node> {
  readonly kind: "element";
  readonly name: string;
  readonly attributes: readonly (readonly [name: string, value: string])[];
  readonly children: Iterable<Node>;
}

/** 접두사에서 이름공간 URI 로. 빈 접두사는 기본 이름공간이다. */
type Scope = ReadonlyMap<string, string>;

const ROOT_SCOPE: Scope = new Map([
  ["", ""],
  ["xml", NS.xml],
]);

/**
 * 파서의 트리를 `XmlElement` 로 바꾼다.
 *
 * 이름공간은 파서가 준 값을 쓰지 않고 여기서 푼다. Node 의 파서는 이름공간을 모르고,
 * 브라우저마다 어긴 이름공간을 봐주는 정도가 다르다.
 */
export function buildTree<Node>(
  root: ParsedElement<Node>,
  read: (node: Node) => ParsedNode<Node>,
): XmlElement {
  const toElement = (element: ParsedElement<Node>, outer: Scope, depth: number): XmlElement => {
    if (depth > MAX_DEPTH) {
      throw new XmlError("malformed");
    }
    const scope = declareNamespaces(element.attributes, outer);
    const { ns, name } = resolveName(element.name, scope, scope.get("") ?? "");
    // 브라우저는 파싱에 실패하면 예외 대신 이 이름의 요소를 끼워 넣는다. 진짜와 가릴 수 없어 둘 다 막는다.
    if (name === "parsererror") {
      throw new XmlError("malformed");
    }
    return {
      kind: "element",
      ns,
      name,
      attributes: resolveAttributes(element.attributes, scope),
      children: toChildren(element.children, scope, depth),
    };
  };

  const toChildren = (nodes: Iterable<Node>, scope: Scope, depth: number): XmlNode[] => {
    const children: XmlNode[] = [];
    let text = "";
    const flushText = () => {
      if (text !== "") {
        children.push({ kind: "text", text });
        text = "";
      }
    };
    for (const node of nodes) {
      const parsed = read(node);
      if (parsed.kind === "text") {
        text += parsed.text;
        continue;
      }
      flushText();
      if (parsed.kind === "instruction" && !isNcName(parsed.target)) {
        throw new XmlError("malformed");
      }
      children.push(parsed.kind === "element" ? toElement(parsed, scope, depth + 1) : parsed);
    }
    flushText();
    return children;
  };

  return toElement(root, ROOT_SCOPE, 1);
}

function declareNamespaces(attributes: ParsedElement<unknown>["attributes"], outer: Scope): Scope {
  const declarations = attributes.filter(([name]) => isDeclaration(name));
  if (declarations.length === 0) {
    return outer;
  }
  const scope = new Map(outer);
  for (const [name, uri] of declarations) {
    const prefix = name.slice("xmlns:".length);
    if (!isLegalDeclaration(name, prefix, uri)) {
      throw new XmlError("malformed");
    }
    scope.set(prefix, uri);
  }
  return scope;
}

const isDeclaration = (name: string) => name === "xmlns" || name.startsWith("xmlns:");

function isLegalDeclaration(name: string, prefix: string, uri: string): boolean {
  if (uri === NS.xmlns || prefix === "xmlns" || (prefix === "xml") !== (uri === NS.xml)) {
    return false;
  }
  return name === "xmlns" || (isNcName(prefix) && uri !== "");
}

function resolveAttributes(
  attributes: ParsedElement<unknown>["attributes"],
  scope: Scope,
): XmlAttribute[] {
  const seen = new Set<string>();
  return attributes
    .filter(([name]) => !isDeclaration(name))
    .map(([qualifiedName, value]) => {
      const { ns, name } = resolveName(qualifiedName, scope, "");
      const key = `${name} ${ns}`;
      if (seen.has(key)) {
        throw new XmlError("malformed");
      }
      seen.add(key);
      return { ns, name, value };
    });
}

function resolveName(qualifiedName: string, scope: Scope, defaultNs: string) {
  const colon = qualifiedName.indexOf(":");
  const name = qualifiedName.slice(colon + 1);
  const ns = colon === -1 ? defaultNs : scope.get(qualifiedName.slice(0, colon));
  if (colon === 0 || ns === undefined || !isNcName(name)) {
    throw new XmlError("malformed");
  }
  return { ns, name };
}
