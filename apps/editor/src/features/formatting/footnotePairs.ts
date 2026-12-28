/** 각주의 참조와 블록을 짝짓는 규칙(docs/ARCHITECTURE.md §5.4). 문서만 보고 화면은 모른다. */

import type { Node } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { type MarkRun, markRuns, type Range } from "./markRuns.js";
import { markType } from "./schema.js";

/** `validateShape` 가 받는 id. XHTML 의 `id` 로 그대로 쓴다. */
const VALID_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u;
/** 편집기가 매기는 번호. 원본에서 온 `*` 나 `[1]`, 낱말에 붙은 참조는 작가의 글이라 고치거나 지우지 않는다. */
const NUMBER = /^\d{1,9}$/u;

export interface Reference extends MarkRun {
  id: string;
}

export interface Block {
  id: string;
  position: number;
  node: Node;
}

interface Pairs {
  /** 글에 나오는 순서. 각주 안에 있는 참조는 본문의 것 뒤에 온다. */
  references: readonly Reference[];
  blocks: readonly Block[];
}

const cache = new WeakMap<Node, Pairs>();

export function pairsIn(doc: Node): Pairs {
  let pairs = cache.get(doc);
  if (pairs === undefined) {
    const blocks: Block[] = [];
    doc.forEach((node, position) => {
      if (node.type.name === "footnote_block") {
        blocks.push({ id: String(node.attrs.id), position, node });
      }
    });
    const references = markRuns(doc, markType(doc.type.schema, "footnote")).map((run) => ({
      ...run,
      id: String(run.mark.attrs.id),
    }));
    pairs = { references, blocks };
    cache.set(doc, pairs);
  }
  return pairs;
}

/** 본문에서 시작한 범위에서 챕터 끝의 각주를 뺀다. 모두 골라 바꿔도 각주의 글은 바뀌지 않는다. */
export function withoutBlocks(doc: Node, { from, to }: Range): Range {
  const start = pairsIn(doc).blocks[0]?.position ?? doc.content.size;
  return { from, to: from < start ? Math.min(to, start) : to };
}

export const newId = (): string => `n${crypto.randomUUID().replaceAll("-", "")}`;

export const isNumber = ({ text }: Pick<Reference, "text">): boolean => NUMBER.test(text);

/** 참조의 id 를 처음 나온 순서로. */
const idsOf = (references: readonly Reference[]): string[] => [
  ...new Set(references.map(({ id }) => id)),
];

/** 짝 없는 참조, 겹치거나 쓸 수 없는 블록의 id 를 고친다. 그대로 두면 서버가 챕터를 거절한다. */
export function repairPairs(tr: Transaction, arriving: ReadonlyMap<string, Node>): void {
  const seen = new Set<string>();
  for (const { id, position } of pairsIn(tr.doc).blocks) {
    if (seen.has(id) || !VALID_ID.test(id)) {
      tr.setNodeAttribute(position, "id", newId());
    } else {
      seen.add(id);
    }
  }
  for (const id of idsOf(pairsIn(tr.doc).references)) {
    const node = arriving.get(id);
    if (!seen.has(id) && node !== undefined) {
      tr.insert(tr.doc.content.size, node);
      seen.add(id);
    }
  }
  // 함께 온 블록 안에도 참조가 있을 수 있어 다 놓은 뒤에 본다.
  for (const reference of pairsIn(tr.doc).references.toReversed()) {
    if (!seen.has(reference.id)) {
      removeReference(tr, reference);
    }
  }
}

function removeReference(tr: Transaction, reference: Reference): void {
  if (isNumber(reference)) {
    tr.delete(reference.from, reference.to);
  } else {
    tr.removeMark(reference.from, reference.to, reference.mark);
  }
}

/** 이번에 참조를 모두 잃은 블록을 지운다. 처음부터 참조가 없던 블록은 가져온 책의 것이라 둔다. */
export function dropOrphans(tr: Transaction, before: Node): void {
  const had = new Set(idsOf(pairsIn(before).references));
  const findOrphan = () => {
    const { references, blocks } = pairsIn(tr.doc);
    const has = new Set(idsOf(references));
    return blocks.find(({ id }) => had.has(id) && !has.has(id));
  };
  // 지운 블록 안의 참조가 다른 블록의 마지막 참조였을 수 있어 하나씩 다시 찾는다.
  for (let orphan = findOrphan(); orphan !== undefined; orphan = findOrphan()) {
    tr.delete(orphan.position, orphan.position + orphan.node.nodeSize);
  }
}

/** 같은 번호가 맞붙어 `11` 처럼 이어졌으면 하나만 남긴다. 그대로 두면 다른 번호로 보인다. */
export function joinRepeated(tr: Transaction, before: Node): void {
  const labels = new Map(
    pairsIn(before)
      .references.filter(isNumber)
      .map(({ id, text }) => [id, text]),
  );
  for (const { id, from, to, text } of pairsIn(tr.doc).references.toReversed()) {
    const label = labels.get(id);
    if (label !== undefined && text !== label && text.replaceAll(label, "") === "") {
      tr.delete(from + label.length, to);
    }
  }
}

/** 참조가 늘거나 줄거나 옮겨졌으면 블록을 참조의 순서로 놓고 번호를 다시 매긴다. */
export function reorder(tr: Transaction, before: Node): void {
  const old = pairsIn(before).references;
  if (idsOf(old).join() === idsOf(pairsIn(tr.doc).references).join()) {
    return;
  }
  sortBlocks(tr);
  const first = firstNumber(old);
  if (first !== null) {
    renumber(tr, first);
  }
}

function sortBlocks(tr: Transaction): void {
  const { references, blocks } = pairsIn(tr.doc);
  const [start] = blocks;
  if (start === undefined) {
    return;
  }
  // 각주 안의 참조로도 순서를 정하면 블록을 옮길 때마다 순서가 달라져 끝나지 않을 수 있다.
  const order = idsOf(references.filter(({ from }) => from < start.position));
  const isPlaced = ({ id }: Block) => order.includes(id);
  const placed = blocks
    .filter(isPlaced)
    .toSorted((one, other) => order.indexOf(one.id) - order.indexOf(other.id));
  const sorted = blocks.map((block) => (isPlaced(block) ? (placed.shift() ?? block) : block));
  if (sorted.every((block, index) => block === blocks[index])) {
    return;
  }
  const { anchor, head } = tr.selection;
  tr.replaceWith(
    start.position,
    tr.doc.content.size,
    sorted.map(({ node }) => node),
  );
  // 통째로 바꿔 끼우면 커서가 마지막 블록으로 밀려, 이어 친 글이 다른 각주에 들어간다.
  const moved = pairsIn(tr.doc).blocks;
  const follow = (position: number): number => {
    const block = blocks.findLast((one) => one.position < position);
    return block === undefined
      ? position
      : position - block.position + (moved[sorted.indexOf(block)]?.position ?? block.position);
  };
  tr.setSelection(
    TextSelection.between(tr.doc.resolve(follow(anchor)), tr.doc.resolve(follow(head))),
  );
}

/** 번호가 이어지는 첫 수. 책 전체에 번호를 매긴 원본이면 1 이 아니다. 이어지지 않으면 손대지 않도록 `null` 이다. */
function firstNumber(references: readonly Reference[]): number | null {
  const numbers = numbersOf(references);
  const [first] = numbers.values();
  if (first === undefined) {
    return 1;
  }
  const isRegular =
    [...numbers.values()].every((number, index) => number === first + index) &&
    references.every(
      (reference) => !isNumber(reference) || Number(reference.text) === numbers.get(reference.id),
    );
  return isRegular ? first : null;
}

/** id 마다 처음 나온 번호. */
function numbersOf(references: readonly Reference[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const reference of references) {
    if (isNumber(reference) && !numbers.has(reference.id)) {
      numbers.set(reference.id, Number(reference.text));
    }
  }
  return numbers;
}

function renumber(tr: Transaction, first: number): void {
  const references = pairsIn(tr.doc).references.filter(isNumber);
  const ids = idsOf(references);
  for (const { id, from, to, text } of references.toReversed()) {
    const label = String(first + ids.indexOf(id));
    if (label !== text) {
      const marks = tr.doc.resolve(from).nodeAfter?.marks;
      tr.replaceWith(from, to, tr.doc.type.schema.text(label, marks));
    }
  }
}

/** `position` 에 새로 넣을 참조의 번호. 앞뒤의 번호는 `reorder` 가 맞춘다. */
export function numberAt(doc: Node, position: number): string {
  const numbers = pairsIn(doc).references.filter(isNumber);
  const before = numbers.findLast(({ to }) => to <= position);
  if (before !== undefined) {
    return String(Number(before.text) + 1);
  }
  return numbers[0]?.text ?? "1";
}

/** `position` 에 넣을 참조의 블록이 갈 자리. 앞 참조의 블록 바로 뒤다. */
export function blockPositionFor(doc: Node, position: number): number {
  const { references, blocks } = pairsIn(doc);
  const ids = new Set(references.filter(({ to }) => to <= position).map(({ id }) => id));
  const before = blocks.findLast(({ id }) => ids.has(id));
  if (before !== undefined) {
    return before.position + before.node.nodeSize;
  }
  return blocks[0]?.position ?? doc.content.size;
}
