import type {
  Block,
  Blocks,
  ChapterDoc,
  ChapterNode,
  FootnoteBlock,
  Heading,
  Inline,
  ListItem,
  Mark,
  Paragraph,
} from "./document.js";
import {
  childrenOf,
  isNumbered,
  mapReferences,
  numbersOf,
  partsOf,
  referencesIn,
} from "./footnoteReferences.js";
import { MAX_LIST_START } from "./validateShape.js";

/** 나눈 것의 앞과 뒤. 한쪽에 남는 것이 없으면 `undefined` 다. */
type Halves<Node> = readonly [Node | undefined, Node | undefined];

/** 둘로 가르면 읽기나 번호가 두 번 나오는 마크. */
const WHOLE_MARKS: readonly Mark["type"][] = ["ruby", "footnote"];

/**
 * 챕터를 `at` 에서 둘로 나눈다. 어느 한쪽에 글도 이미지도 장면 전환도 없으면 `null` 이다.
 *
 * `at` 은 `content` 를 따라간 번호이고, 마지막 수는 자식 사이의 틈이다. 글이 든 블록에서는 ProseMirror 의 `parentOffset`
 * 과 같이 UTF-16 단위로 세고 줄바꿈은 1 이다. 이미지의 캡션이면 이미지 뒤에서, 루비나 각주 표시의 가운데면 그 뒤에서
 * 나눈다. 각주 블록은 참조를 따라가고, 양쪽이 가리키면 양쪽에 둔다.
 */
export function splitChapter(
  doc: ChapterDoc,
  at: readonly number[],
): readonly [ChapterDoc, ChapterDoc] | null {
  const { blocks, notes } = partsOf(doc);
  const [before, after] = cutChildren(blocks, at);
  if (!(before.some(hasContent) && after.some(hasContent))) {
    return null;
  }
  const inTail = reachedFrom(after, notes);
  // 아무도 가리키지 않는 각주는 원래 챕터에 남는다.
  const left = notes.filter((note) => !inTail.has(note));
  const inHead = new Set([...left, ...reachedFrom([...before, ...left], notes)]);
  const halves = [
    [...before, ...notes.filter((note) => inHead.has(note))],
    [...after, ...notes.filter((note) => inTail.has(note))],
  ] as const;
  const isOwnNumbering = countsFromOne(doc);
  const [head, tail] = halves.map(
    (content) =>
      ({
        type: "doc",
        content: isOwnNumbering ? renumber(content) : content,
      }) as unknown as ChapterDoc,
  ) as [ChapterDoc, ChapterDoc];
  return [head, tail];
}

const hasContent = (node: ChapterNode): boolean =>
  node.type === "text" ||
  node.type === "image" ||
  node.type === "horizontal_rule" ||
  childrenOf(node).some(hasContent);

function cutChildren<Node extends ChapterNode>(
  children: readonly Node[],
  [index = 0, ...rest]: readonly number[],
): readonly [Node[], Node[]] {
  const child = children[index];
  if (rest.length === 0 || child === undefined) {
    return [children.slice(0, index), children.slice(index)];
  }
  const [before, after] = cutNode(child, rest) as Halves<Node>;
  return [
    [...children.slice(0, index), ...(before === undefined ? [] : [before])],
    [...(after === undefined ? [] : [after]), ...children.slice(index + 1)],
  ];
}

function cutNode(node: ChapterNode, at: readonly number[]): Halves<ChapterNode> {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return cutText(node, at[0] ?? 0);
    case "blockquote": {
      const [before, after] = cutChildren(node.content, at);
      const quoteOf = (content: Block[]) => ({ ...node, content: content as unknown as Blocks });
      return [filled(before, quoteOf), filled(after, quoteOf)];
    }
    case "bullet_list":
    case "ordered_list": {
      const [before, after] = cutChildren(node.content, at);
      const listOf = (content: ListItem[]) => ({ ...node, content }) as unknown as Block;
      const rest = filled(after, listOf);
      return [
        filled(before, listOf),
        rest?.type === "ordered_list"
          ? {
              ...rest,
              attrs: { start: Math.min(rest.attrs.start + before.length, MAX_LIST_START) },
            }
          : rest,
      ];
    }
    case "list_item": {
      const [before, after] = cutChildren<Block>(node.content, at);
      const itemOf = (content: Block[]) => ({ ...node, content }) as unknown as ListItem;
      // 항목은 문단으로 시작해야 한다.
      return [
        filled(before, itemOf),
        filled(after, (content) =>
          itemOf(content[0]?.type === "paragraph" ? content : [{ type: "paragraph" }, ...content]),
        ),
      ];
    }
    default:
      return [node, undefined];
  }
}

const filled = <Node, Result>(
  nodes: Node[],
  make: (nodes: Node[]) => Result,
): Result | undefined => (nodes.length === 0 ? undefined : make(nodes));

const sizeOf = (inline: Inline): number => (inline.type === "text" ? inline.text.length : 1);

function cutText<Node extends Paragraph | Heading>(node: Node, at: number): Halves<Node> {
  const inlines = node.content ?? [];
  const size = inlines.reduce((sum, inline) => sum + sizeOf(inline), 0);
  const offset = clearOfMarks(inlines, isInsidePair(inlines, at) ? at + 1 : at);
  if (offset >= size) {
    return [node, undefined];
  }
  if (offset <= 0) {
    return [undefined, node];
  }
  const before: Inline[] = [];
  const after: Inline[] = [];
  let start = 0;
  for (const inline of inlines) {
    const end = start + sizeOf(inline);
    if (end <= offset) {
      before.push(inline);
    } else if (start >= offset || inline.type !== "text") {
      after.push(inline);
    } else {
      before.push({ ...inline, text: inline.text.slice(0, offset - start) });
      after.push({ ...inline, text: inline.text.slice(offset - start) });
    }
    start = end;
  }
  return [
    { ...node, content: before },
    { ...node, content: after },
  ];
}

/** 서로게이트 쌍의 가운데면 글자 하나가 깨진다. */
function isInsidePair(inlines: readonly Inline[], offset: number): boolean {
  const units = inlines.map((inline) => (inline.type === "text" ? inline.text : "\n")).join("");
  return offset > 0 && (units.codePointAt(offset - 1) ?? 0) > 0xff_ff;
}

/** `offset` 이 가르면 안 되는 마크의 가운데면 그것이 끝나는 자리. */
function clearOfMarks(inlines: readonly Inline[], offset: number): number {
  const runs = WHOLE_MARKS.flatMap((type) => {
    const found: { key: string; from: number; to: number }[] = [];
    let start = 0;
    for (const inline of inlines) {
      const end = start + sizeOf(inline);
      const mark = inline.type === "text" && inline.marks?.find((one) => one.type === type);
      const last = found.at(-1);
      const key = JSON.stringify(mark);
      if (mark && last?.to === start && last.key === key) {
        last.to = end;
      } else if (mark) {
        found.push({ key, from: start, to: end });
      }
      start = end;
    }
    return found;
  });
  let clear = offset;
  while (true) {
    const at = clear;
    const run = runs.find(({ from, to }) => from < at && at < to);
    if (run === undefined) {
      return clear;
    }
    clear = run.to;
  }
}

/** `nodes` 가 가리키는 각주. 각주 안의 참조도 따라간다. */
function reachedFrom(
  nodes: readonly ChapterNode[],
  notes: readonly FootnoteBlock[],
): Set<FootnoteBlock> {
  const byId = new Map(notes.map((note) => [note.attrs.id, note]));
  const reached = new Set<FootnoteBlock>();
  const follow = (from: readonly ChapterNode[]) => {
    for (const { id } of referencesIn(from)) {
      const note = byId.get(id);
      if (note !== undefined && !reached.has(note)) {
        reached.add(note);
        follow([note]);
      }
    }
  };
  follow(nodes);
  return reached;
}

/** 번호가 1 부터 빠짐없이 이어진다. 책 전체에 번호를 매긴 원본이나 섞인 번호면 거짓이고, 그런 번호는 고치지 않는다. */
function countsFromOne({ content }: ChapterDoc): boolean {
  const references = referencesIn(content).filter(isNumbered);
  const numbers = numbersOf(references);
  return (
    [...numbers.values()].every((number, index) => number === index + 1) &&
    references.every(({ id, text }) => Number(text) === numbers.get(id))
  );
}

function renumber(content: readonly (Block | FootnoteBlock)[]): (Block | FootnoteBlock)[] {
  const ids = [...numbersOf(referencesIn(content)).keys()];
  const numbers = new Map(ids.map((id, index) => [id, String(index + 1)]));
  return mapReferences(content, (reference) =>
    isNumbered(reference)
      ? { ...reference, text: numbers.get(reference.id) ?? reference.text }
      : reference,
  );
}
