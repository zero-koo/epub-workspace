import { childrenOf } from "./childrenOf.js";
import type { ChapterDoc, ChapterNode } from "./document.js";

/** 본문에 나오는 제목 블록의 글. 줄바꿈은 빈칸 하나이고 각주 표시는 뺀다. */
export const headingsOf = ({ content }: ChapterDoc): string[] => content.flatMap(headingsIn);

const headingsIn = (node: ChapterNode): string[] =>
  node.type === "heading"
    ? [
        childrenOf(node)
          .filter((inline) => !isFootnoteMarker(inline))
          .map((inline) => (inline.type === "text" ? inline.text : " "))
          .join(""),
      ]
    : childrenOf(node).flatMap(headingsIn);

const isFootnoteMarker = (node: ChapterNode): boolean =>
  node.type === "text" && (node.marks ?? []).some(({ type }) => type === "footnote");
