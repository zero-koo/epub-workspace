import type { ChapterDoc, ChapterNode, Inline, Mark, Text } from "./document.js";

/** 마크의 순서에는 뜻이 없다. 편집기의 스키마도 이 순서로 등록하면 저장된 문서와 순서가 같다. */
const MARK_ORDER: Record<Mark["type"], number> = {
  bold: 0,
  italic: 1,
  underline: 2,
  strikethrough: 3,
  ruby: 4,
  link: 5,
  footnote: 6,
};

/**
 * 뜻이 같은 문서를 같은 JSON 으로 만든다. 저장이 아니라 비교에 쓴다. 뜻이 같다는 말은 docs/ARCHITECTURE.md §5.4 가 정한다.
 *
 * `validateShape` 를 통과한 문서를 받는다. 깊이가 32 까지라 재귀해도 된다.
 */
export const normalize = (doc: ChapterDoc): ChapterDoc => normalizeNode(doc) as ChapterDoc;

function normalizeNode(node: ChapterNode): ChapterNode {
  if (node.type === "text") {
    return normalizeText(node);
  }
  if (node.type === "hard_break") {
    return { type: "hard_break" };
  }
  const children = "content" in node ? (node.content ?? []) : [];
  const content = mergeTexts(children.map(normalizeNode));
  return {
    type: node.type,
    ...("attrs" in node ? { attrs: sortKeys(node.attrs) } : {}),
    ...(content.length > 0 ? { content } : {}),
  } as ChapterNode;
}

function normalizeText({ text, marks = [] }: Text): Text {
  const sorted = marks
    .toSorted((a, b) => MARK_ORDER[a.type] - MARK_ORDER[b.type])
    // 마크의 속성은 하나뿐이라 순서가 없다.
    .map((mark) =>
      "attrs" in mark ? { type: mark.type, attrs: mark.attrs } : { type: mark.type },
    );
  return { type: "text", ...(sorted.length > 0 ? { marks: sorted as Mark[] } : {}), text };
}

/** 이웃한 텍스트의 마크가 같으면 한 텍스트다. */
function mergeTexts(nodes: readonly ChapterNode[]): ChapterNode[] {
  const merged: ChapterNode[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (node.type === "text" && last?.type === "text" && sameMarks(last, node)) {
      merged[merged.length - 1] = { ...last, text: last.text + node.text };
    } else {
      merged.push(node);
    }
  }
  return merged;
}

const sameMarks = (a: Inline, b: Inline) => JSON.stringify(a.marks) === JSON.stringify(b.marks);

const sortKeys = (attrs: object) =>
  Object.fromEntries(Object.entries(attrs).toSorted(([a], [b]) => (a < b ? -1 : 1)));
