import { createAdapter, type XmlAdapter } from "./adapter.js";
import { buildTree, type ParsedElement, type ParsedNode } from "./build.js";
import { XmlError } from "./error.js";

/** 브라우저에서 쓰는 어댑터. `DOMParser` 는 문서를 읽기만 하고 스크립트나 이미지를 불러오지 않는다. */
export const browserXmlAdapter: XmlAdapter = createAdapter((source) => {
  const root = new DOMParser().parseFromString(source, "application/xml").documentElement;
  return buildTree(readElement(root), readNode);
});

const readElement = (element: Element): ParsedElement<ChildNode> => ({
  kind: "element",
  name: element.nodeName,
  attributes: Array.from(element.attributes, ({ name, value }) => [name, value] as const),
  // DOMParser 는 `<template>` 의 자식을 `childNodes` 가 아니라 `content` 에 넣는다.
  children:
    element instanceof HTMLTemplateElement ? element.content.childNodes : element.childNodes,
});

function readNode(node: ChildNode): ParsedNode<ChildNode> {
  switch (node.nodeType) {
    case Node.ELEMENT_NODE:
      return readElement(node as Element);
    case Node.TEXT_NODE:
    case Node.CDATA_SECTION_NODE:
      return { kind: "text", text: (node as CharacterData).data };
    case Node.COMMENT_NODE:
      return { kind: "comment", text: (node as Comment).data };
    case Node.PROCESSING_INSTRUCTION_NODE: {
      const { target, data } = node as ProcessingInstruction;
      return { kind: "instruction", target, data };
    }
    default:
      throw new XmlError("malformed");
  }
}
