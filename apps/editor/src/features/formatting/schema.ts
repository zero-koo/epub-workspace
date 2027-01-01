import type { MarkType, NodeType, Schema } from "@tiptap/pm/model";

type NodeName =
  | "blockquote"
  | "bullet_list"
  | "footnote_block"
  | "heading"
  | "horizontal_rule"
  | "list_item"
  | "ordered_list"
  | "paragraph";
type MarkName =
  | "bold"
  | "footnote"
  | "italic"
  | "link"
  | "ruby"
  | "strikethrough"
  | "subscript"
  | "superscript"
  | "underline";

/** 원고의 스키마에 늘 있는 노드(docs/ARCHITECTURE.md §5.4). */
export function nodeType(schema: Schema, name: NodeName): NodeType {
  const type = schema.nodes[name];
  if (type === undefined) {
    throw new Error(`스키마에 ${name} 노드가 없다`);
  }
  return type;
}

export function markType(schema: Schema, name: MarkName): MarkType {
  const type = schema.marks[name];
  if (type === undefined) {
    throw new Error(`스키마에 ${name} 마크가 없다`);
  }
  return type;
}
