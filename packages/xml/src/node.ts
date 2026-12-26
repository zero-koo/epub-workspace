import {
  XmlCdata as ParserCdata,
  XmlComment as ParserComment,
  XmlElement as ParserElement,
  XmlProcessingInstruction as ParserInstruction,
  type XmlNode as ParserNode,
  XmlText as ParserText,
  parseXml,
} from "@rgrove/parse-xml";
import { createAdapter, type XmlAdapter } from "./adapter.js";
import { buildTree, type ParsedElement, type ParsedNode } from "./build.js";
import { XmlError } from "./error.js";
import { MAX_DEPTH } from "./tree.js";

/** 서버에서 쓰는 어댑터. */
export const nodeXmlAdapter: XmlAdapter = createAdapter((source) => {
  const root = parseRoot(source);
  if (!root) {
    throw new XmlError("malformed");
  }
  return buildTree(readElement(root), readNode);
});

function parseRoot(source: string): ParserElement | null {
  try {
    return parseXml(source, { preserveComments: true, maxElementDepth: MAX_DEPTH }).root;
  } catch {
    // biome-ignore lint/style/useErrorCause: 파서의 오류 메시지가 원고를 인용한다
    throw new XmlError("malformed");
  }
}

const readElement = (element: ParserElement): ParsedElement<ParserNode> => ({
  kind: "element",
  name: element.name,
  attributes: Object.entries(element.attributes),
  children: element.children,
});

function readNode(node: ParserNode): ParsedNode<ParserNode> {
  if (node instanceof ParserElement) {
    return readElement(node);
  }
  if (node instanceof ParserText || node instanceof ParserCdata) {
    return { kind: "text", text: node.text };
  }
  if (node instanceof ParserComment) {
    return { kind: "comment", text: node.content };
  }
  if (node instanceof ParserInstruction) {
    return { kind: "instruction", target: node.name, data: node.content };
  }
  throw new XmlError("malformed");
}
