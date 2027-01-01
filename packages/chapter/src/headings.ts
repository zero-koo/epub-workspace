import type { ChapterDoc, ChapterNode } from "./document.js";
import { childrenOf } from "./footnoteReferences.js";

/** 본문에 나오는 제목 블록의 글. 줄바꿈은 빈칸 하나다. */
export const headingsOf = ({ content }: ChapterDoc): string[] => content.flatMap(headingsIn);

const headingsIn = (node: ChapterNode): string[] =>
  node.type === "heading"
    ? [
        childrenOf(node)
          .map((inline) => (inline.type === "text" ? inline.text : " "))
          .join(""),
      ]
    : childrenOf(node).flatMap(headingsIn);
