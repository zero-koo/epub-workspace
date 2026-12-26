import { XmlError } from "./error.js";
import { isNamespaceUri, isNcName } from "./names.js";
import {
  MAX_DEPTH,
  NS,
  PARSER_ERROR,
  XML_SPACE,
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

/**
 * 한 요소가 선언한 접두사와 바깥 요소의 범위. 빈 접두사는 기본 이름공간이다.
 * 바깥 것을 복사하지 않고 거슬러 올라가며 찾는다. 복사하면 선언이 많은 입력에서 시간이 제곱으로 는다.
 */
interface Scope {
  readonly declared: ReadonlyMap<string, string>;
  readonly outer: Scope | undefined;
}

const ROOT_SCOPE: Scope = {
  declared: new Map([
    ["", ""],
    ["xml", NS.xml],
  ]),
  outer: undefined,
};

function lookUp(prefix: string, from: Scope): string | undefined {
  for (let scope: Scope | undefined = from; scope; scope = scope.outer) {
    const ns = scope.declared.get(prefix);
    if (ns !== undefined) {
      return ns;
    }
  }
  return undefined;
}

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
    const { ns, name } = resolveName(element.name, scope, lookUp("", scope) ?? "");
    if (name === PARSER_ERROR) {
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
  const declared = new Map<string, string>();
  for (const [name, uri] of declarations) {
    const prefix = name.slice("xmlns:".length);
    if (!isLegalDeclaration(name, prefix, uri)) {
      throw new XmlError("malformed");
    }
    declared.set(prefix, uri);
  }
  return { declared, outer };
}

const isDeclaration = (name: string) => name === "xmlns" || name.startsWith("xmlns:");

function isLegalDeclaration(name: string, prefix: string, uri: string): boolean {
  if (uri === NS.xmlns || prefix === "xmlns" || (prefix === "xml") !== (uri === NS.xml)) {
    return false;
  }
  return isNamespaceUri(uri) && (name === "xmlns" || (isNcName(prefix) && uri !== ""));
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
      // Node 의 파서는 `xml:space` 의 다른 값을 거절한다. 브라우저도 같게 한다.
      if (seen.has(key) || (qualifiedName === "xml:space" && !XML_SPACE.has(value))) {
        throw new XmlError("malformed");
      }
      seen.add(key);
      return { ns, name, value };
    });
}

function resolveName(qualifiedName: string, scope: Scope, defaultNs: string) {
  const colon = qualifiedName.indexOf(":");
  const name = qualifiedName.slice(colon + 1);
  const ns = colon === -1 ? defaultNs : lookUp(qualifiedName.slice(0, colon), scope);
  if (colon === 0 || ns === undefined || !isNcName(name)) {
    throw new XmlError("malformed");
  }
  return { ns, name };
}
