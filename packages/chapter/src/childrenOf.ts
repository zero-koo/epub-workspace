import type { ChapterNode } from "./document.js";

export const childrenOf = (node: ChapterNode): readonly ChapterNode[] =>
  "content" in node ? (node.content ?? []) : [];
