/** 그때 글과 지금 글의 다른 곳을 한 본문에 적는다(docs/SCREENS.md §12). */

import type { Block, ChapterDoc, FootnoteBlock, Inline, Mark } from "@epub/chapter";
import { align, type Step } from "./align.js";
import { type Box, type Boxed, type Leaf, leavesOf, rebuild } from "./leaves.js";
import { type ChangeKind, compareWords, type Run } from "./words.js";

/** 챕터 문서에 바뀐 곳을 적는 마크 `change` 와 설명 `change_note` 를 더한 것. */
export interface ComparedNode {
  type: string;
  attrs?: object;
  marks?: readonly (Mark | ChangeMark)[];
  content?: readonly ComparedNode[];
  text?: string;
}

interface ChangeMark {
  type: "change";
  attrs: { kind: ChangeKind };
}

export interface Comparison {
  doc: ComparedNode;
  /** 이어진 다른 글은 한 곳이다. */
  places: number;
  hasRestyled: boolean;
}

/** 지금 글의 틀에 그때 글을 끼운다. */
export function compare(before: ChapterDoc, after: ChapterDoc): Comparison {
  const now = partsOf(after);
  const old = partsOf(renameFootnotes(before, now.footnotes));
  const body = compareBlocks(old.blocks, now.blocks);
  const footnotes = compareFootnotes(old.footnotes, now.footnotes);
  const all = [body, ...footnotes];
  return {
    doc: {
      type: "doc",
      content: [...body.content, ...footnotes.map(({ id, content }) => footnoteNode(id, content))],
    },
    places: all.reduce((total, { places }) => total + places, 0),
    hasRestyled: all.some((part) => part.hasRestyled),
  };
}

interface Compared {
  content: ComparedNode[];
  places: number;
  hasRestyled: boolean;
}

interface Parts {
  blocks: Block[];
  footnotes: FootnoteBlock[];
}

function partsOf({ content }: ChapterDoc): Parts {
  const parts: Parts = { blocks: [], footnotes: [] };
  for (const node of content) {
    if (node.type === "footnote_block") {
      parts.footnotes.push(node);
    } else {
      parts.blocks.push(node);
    }
  }
  return parts;
}

const footnoteNode = (id: string, content: ComparedNode[]): ComparedNode => ({
  type: "footnote_block",
  attrs: { id },
  content,
});

/** 잘라 붙인 각주는 내용이 같아도 새 `id` 를 받는다. 지금의 `id` 로 바꿔 같은 각주로 맞춘다. */
function renameFootnotes(before: ChapterDoc, now: readonly FootnoteBlock[]): ChapterDoc {
  const old = partsOf(before).footnotes;
  const oldIds = new Set(old.map(({ attrs }) => attrs.id));
  const nowIds = new Set(now.map(({ attrs }) => attrs.id));
  const moved = new Map(
    now
      .filter(({ attrs }) => !oldIds.has(attrs.id))
      .map(({ attrs, content }) => [JSON.stringify(content), attrs.id]),
  );
  const names = new Map<string, string>();
  for (const { attrs, content } of old) {
    const text = JSON.stringify(content);
    const id = moved.get(text);
    if (id !== undefined && !nowIds.has(attrs.id)) {
      names.set(attrs.id, id);
      moved.delete(text);
    }
  }
  if (names.size === 0) {
    return before;
  }
  return JSON.parse(JSON.stringify(before), (_, value) => {
    const isFootnote = value?.type === "footnote" || value?.type === "footnote_block";
    const id = isFootnote ? names.get(value.attrs.id) : undefined;
    return id === undefined ? value : { ...value, attrs: { id } };
  }) as ChapterDoc;
}

/** 각주는 `id` 로 맞춘다. 차례는 본문의 참조를 따르므로 견주지 않는다. */
function compareFootnotes(
  before: readonly FootnoteBlock[],
  after: readonly FootnoteBlock[],
): (Compared & { id: string })[] {
  const old = new Map(before.map(({ attrs, content }) => [attrs.id, content]));
  const now = new Map(after.map(({ attrs, content }) => [attrs.id, content]));
  const ids = [...now.keys()];
  let place = 0;
  for (const id of old.keys()) {
    if (now.has(id)) {
      place = ids.indexOf(id) + 1;
    } else {
      ids.splice(place, 0, id);
      place += 1;
    }
  }
  return ids.map((id) => ({ id, ...compareBlocks(old.get(id) ?? [], now.get(id) ?? []) }));
}

function compareBlocks(before: readonly Block[], after: readonly Block[]): Compared {
  const steps = align(leavesOf(before), leavesOf(after));
  const moved = movedKeys(steps);
  const boxes = pairBoxes(steps);
  const items: Item[] = [];
  let places = 0;
  let hasRestyled = false;
  let wasWhole = false;
  for (const step of steps) {
    if (step.kind === "pair") {
      const pair = comparePair(step, boxes);
      items.push(...pair.items.map((item) => ({ ...item, isRemoved: false })));
      places += pair.places;
      hasRestyled ||= pair.hasRestyled;
    } else {
      const { kind, leaf } = step;
      const around = kind === "added" ? leaf.boxes : boxesNow(leaf.boxes, boxes);
      const nodes = wholeLeaf(leaf, kind, moved.has(leaf.key));
      items.push(...nodes.map((node) => ({ node, boxes: around, isRemoved: kind === "removed" })));
      places += wasWhole ? 0 : 1;
    }
    wasWhole = step.kind !== "pair";
  }
  const content = rebuild(keepBoxesWhole(items), (box, children) => ({
    ...box,
    content: children,
  }));
  return { content, places, hasRestyled };
}

/** 우연히 같을 만큼 짧은 글은 옮겼다고 하지 않는다. */
const MOVED_SIZE = 4;

/** 글이 그대로인 채 자리만 바뀐 블록. */
function movedKeys(steps: readonly Step[]): Set<string> {
  const keysOf = (kind: Step["kind"]) =>
    new Set(
      steps.flatMap((step) =>
        step.kind !== "pair" && step.kind === kind && step.leaf.size >= MOVED_SIZE
          ? [step.leaf.key]
          : [],
      ),
    );
  const added = keysOf("added");
  return new Set([...keysOf("removed")].filter((key) => added.has(key)));
}

type Pair = Extract<Step, { kind: "pair" }>;
/** 그때의 목록과 인용마다 지금의 것과, 둘이 처음 만나는 글. */
type BoxPairs = ReadonlyMap<Box, { now: Box; from: Pair }>;

/** 지운 항목을 지금의 목록 안에 보이려고 맞춘다. */
function pairBoxes(steps: readonly Step[]): BoxPairs {
  const pairs = new Map<Box, { now: Box; from: Pair }>();
  const taken = new Set<Box>();
  for (const step of steps) {
    if (step.kind === "pair") {
      const now = step.after[0].boxes;
      for (const [depth, box] of step.before[0].boxes.entries()) {
        const other = now[depth];
        if (other?.type !== box.type) {
          break;
        }
        if (!(pairs.has(box) || taken.has(other))) {
          pairs.set(box, { now: other, from: step });
          taken.add(other);
        }
      }
    }
  }
  return pairs;
}

/** 지운 블록을 감쌀 것. 짝이 있는 데까지는 지금의 것이다. */
function boxesNow(boxes: readonly Box[], pairs: BoxPairs): Box[] {
  const own = boxes.findIndex((box) => !pairs.has(box));
  return boxes.map((box, depth) =>
    own === -1 || depth < own ? (pairs.get(box)?.now ?? box) : box,
  );
}

interface Item extends Boxed<ComparedNode> {
  isRemoved: boolean;
}

/** 지운 블록이 지금의 목록이나 인용 가운데에 끼면 그것을 둘로 가르지 않게 안에 넣는다. */
function keepBoxesWhole(items: readonly Item[]): Item[] {
  const nextNow: (Item | undefined)[] = [];
  let next: Item | undefined;
  for (const item of items.toReversed()) {
    nextNow.push(next);
    next = item.isRemoved ? next : item;
  }
  nextNow.reverse();

  let previous: readonly Box[] = [];
  return items.map((item, at) => {
    if (!item.isRemoved) {
      previous = item.boxes;
      return item;
    }
    const following = nextNow[at]?.boxes ?? [];
    const split = previous.findIndex((box, depth) => box !== following[depth]);
    const shared = previous.slice(0, split === -1 ? previous.length : split);
    if (shared.every((box, depth) => box === item.boxes[depth])) {
      return item;
    }
    // 목록의 자식은 항목뿐이라 앞 항목의 끝에 넣는다.
    const isList = shared.at(-1)?.type.endsWith("_list") === true;
    const around = previous.slice(0, shared.length + (isList ? 1 : 0));
    const own = item.boxes.slice(shared.length);
    return {
      ...item,
      boxes: [...around, ...(own[0]?.type === "list_item" ? own.slice(1) : own)],
    };
  });
}

const marked = (node: Inline | ComparedNode, kind: ChangeKind): ComparedNode => ({
  ...node,
  marks: [{ type: "change", attrs: { kind } }, ...("marks" in node ? (node.marks ?? []) : [])],
});
const noteNode = (text: string, kind: ChangeKind): ComparedNode =>
  marked({ type: "change_note", attrs: { text } }, kind);

const WHOLE_NOTES = {
  horizontal_rule: { removed: "뺀 장면 전환", added: "새 장면 전환" },
  image: { removed: "뺀 이미지", added: "새 이미지" },
};

/** 그때만 있거나 지금만 있는 블록. */
function wholeLeaf({ block }: Leaf, kind: "removed" | "added", isMoved: boolean): ComparedNode[] {
  if (block.type === "horizontal_rule" || block.type === "image") {
    const note = WHOLE_NOTES[block.type][kind];
    return [
      noteNode(isMoved ? `${note} · 옮긴 것` : note, kind),
      marked(block as ComparedNode, kind),
    ];
  }
  const content = (block.content ?? []).map((inline) => marked(inline, kind));
  if (content.length === 0) {
    content.push(noteNode("빈 문단", kind));
  }
  if (isMoved) {
    content.push(noteNode("옮긴 글", kind));
  }
  return [{ ...block, content }];
}

interface ComparedPair {
  items: Boxed<ComparedNode>[];
  places: number;
  hasRestyled: boolean;
}

const inlinesOf = ({ block }: Leaf): readonly Inline[] =>
  block.type === "horizontal_rule" ? [] : (block.content ?? []);

function comparePair(pair: Pair, boxes: BoxPairs): ComparedPair {
  const runs = compareWords(pair.before.map(inlinesOf), pair.after.map(inlinesOf));
  const note = noteOfBlock(pair, boxes);
  const [first = [], ...rest] = paragraphsOf(runs);
  const paragraphs = [note === "" ? first : [noteNode(note, "restyled"), ...first], ...rest];
  const starts = runs.filter(
    ({ change }, at) => change !== null && (runs[at - 1]?.change ?? null) === null,
  );
  return {
    items: pair.after.map(({ block, boxes: around }, at) => ({
      node: block.type === "horizontal_rule" ? block : { ...block, content: paragraphs[at] ?? [] },
      boxes: around,
    })),
    places: starts.length + (note === "" ? 0 : 1),
    hasRestyled: note !== "" || runs.some(({ change }) => change === "restyled"),
  };
}

/** 지금 문단마다의 글. 합쳐져 없어진 자리는 설명만 남는다. */
function paragraphsOf(runs: readonly Run[]): ComparedNode[][] {
  let current: ComparedNode[] = [];
  const paragraphs = [current];
  for (const [at, { change, inline, note }] of runs.entries()) {
    if (inline.type === "paragraph_break") {
      if (change === "added") {
        current.push(noteNode("문단 나눔", change));
        current = [];
        paragraphs.push(current);
      } else {
        current.push(noteNode("문단 합침", "removed"));
      }
    } else if (change === null) {
      current.push(inline);
    } else {
      current.push(marked(inline, change));
      if (note !== "" && runs[at + 1]?.note !== note) {
        current.push(noteNode(note, change));
      }
    }
  }
  return paragraphs;
}

const BOX_LABELS: Record<Exclude<Box["type"], "list_item">, string> = {
  blockquote: "인용",
  ordered_list: "번호 목록",
  bullet_list: "글머리 목록",
};

const blockLabel = ({ block }: Leaf): string =>
  block.type === "heading" ? `제목 ${block.attrs.level}` : "본문";
const boxLabel = ({ boxes }: Leaf): string =>
  boxes.flatMap(({ type }) => (type === "list_item" ? [] : [BOX_LABELS[type]])).join(" 안 ") ||
  "본문";

/** 블록의 종류와 속성에서 바뀐 것. 같으면 비어 있다. */
function noteOfBlock(pair: Pair, boxes: BoxPairs): string {
  const [[before], [after]] = [pair.before, pair.after];
  const notes = [blockLabel, boxLabel].flatMap((labelOf) => {
    const [old, now] = [labelOf(before), labelOf(after)];
    return old === now ? [] : [`${old} → ${now}`];
  });
  for (const box of before.boxes) {
    const paired = boxes.get(box);
    const [old, now] = [box.attrs?.start, paired?.now.attrs?.start];
    if (paired?.from === pair && old !== now) {
      notes.push(`시작 번호 ${old} → ${now}`);
    }
  }
  if (
    before.block.type === "image" &&
    after.block.type === "image" &&
    before.block.attrs.alt !== after.block.attrs.alt
  ) {
    notes.push("이미지 설명 바뀜");
  }
  return notes.join(" · ");
}
