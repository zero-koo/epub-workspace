/** 챕터를 나누고 합칠 때 각주의 참조를 읽고 고치는 일(docs/ARCHITECTURE.md §5.4). */

import { childrenOf } from "./childrenOf.js";
import type { Block, ChapterDoc, ChapterNode, FootnoteBlock, Mark, Text } from "./document.js";

/** 편집기가 매기는 번호. 원본에서 온 `*` 나 `[1]` 은 작가의 글이라 고치지 않는다. */
const NUMBER = /^\d{1,9}$/u;

/** `text` 는 본문에 보이는 표시다. 일부만 굵어 텍스트가 나뉘어 있어도 하나다. */
export interface Reference {
  id: string;
  text: string;
}

export const isNumbered = ({ text }: Reference): boolean => NUMBER.test(text);

export function partsOf({ content }: ChapterDoc): { blocks: Block[]; notes: FootnoteBlock[] } {
  const blocks: Block[] = [];
  const notes: FootnoteBlock[] = [];
  for (const node of content) {
    if (node.type === "footnote_block") {
      notes.push(node);
    } else {
      blocks.push(node);
    }
  }
  return { blocks, notes };
}

const footnoteOf = (node: ChapterNode): string | undefined =>
  node.type === "text" ? node.marks?.find((mark) => mark.type === "footnote")?.attrs.id : undefined;

/** 이웃한 텍스트 가운데 같은 각주를 가리키는 것끼리 묶는다. 참조가 아닌 노드는 혼자다. */
function runsOf(
  children: readonly ChapterNode[],
): { id: string | undefined; nodes: ChapterNode[] }[] {
  const runs: { id: string | undefined; nodes: ChapterNode[] }[] = [];
  for (const node of children) {
    const id = footnoteOf(node);
    const last = runs.at(-1);
    if (id !== undefined && last?.id === id) {
      last.nodes.push(node);
    } else {
      runs.push({ id, nodes: [node] });
    }
  }
  return runs;
}

const textIn = (nodes: readonly ChapterNode[]): string =>
  nodes.map((node) => (node.type === "text" ? node.text : "")).join("");

/** 글에 나오는 순서로 준다. */
export function referencesIn(nodes: readonly ChapterNode[]): Reference[] {
  return runsOf(nodes).flatMap(({ id, nodes: run }) =>
    id === undefined
      ? run.flatMap((node) => referencesIn(childrenOf(node)))
      : [{ id, text: textIn(run) }],
  );
}

/** 참조마다 `change` 가 준 것으로 바꾼 새 노드들. */
export function mapReferences<Node extends ChapterNode>(
  nodes: readonly Node[],
  change: (reference: Reference) => Reference,
): Node[] {
  const mapped = runsOf(nodes).flatMap(({ id, nodes: run }): ChapterNode[] => {
    if (id === undefined) {
      return run.map((node) =>
        childrenOf(node).length === 0
          ? node
          : ({ ...node, content: mapReferences(childrenOf(node), change) } as ChapterNode),
      );
    }
    const text = textIn(run);
    const next = change({ id, text });
    const marked = (run as Text[]).map((node) => withFootnote(node, next.id));
    return next.text === text
      ? marked
      : marked.slice(0, 1).map((node) => ({ ...node, text: next.text }));
  });
  return mapped as Node[];
}

const withFootnote = (node: Text, id: string): Text => ({
  ...node,
  marks: (node.marks ?? []).map(
    (mark): Mark => (mark.type === "footnote" ? { type: "footnote", attrs: { id } } : mark),
  ),
});

/** 각주마다 처음 나온 번호. 번호가 아닌 표시는 뺀다. */
export function numbersOf(references: readonly Reference[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const reference of references) {
    if (isNumbered(reference) && !numbers.has(reference.id)) {
      numbers.set(reference.id, Number(reference.text));
    }
  }
  return numbers;
}

/** 번호가 1 부터 빠짐없이 이어진다. 책 전체에 번호를 매긴 원본이나 섞인 번호면 거짓이고, 그런 번호는 고치지 않는다. */
export function countsFromOne({ content }: ChapterDoc): boolean {
  const references = referencesIn(content).filter(isNumbered);
  const numbers = numbersOf(references);
  return (
    [...numbers.values()].every((number, index) => number === index + 1) &&
    references.every(({ id, text }) => Number(text) === numbers.get(id))
  );
}

/** 표시가 번호인 각주에 나오는 순서로 1 부터 매긴다. */
export function renumber(content: readonly (Block | FootnoteBlock)[]): (Block | FootnoteBlock)[] {
  const ids = [...numbersOf(referencesIn(content)).keys()];
  const numbers = new Map(ids.map((id, index) => [id, String(index + 1)]));
  return mapReferences(content, (reference) =>
    isNumbered(reference)
      ? { ...reference, text: numbers.get(reference.id) ?? reference.text }
      : reference,
  );
}
