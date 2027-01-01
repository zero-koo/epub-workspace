/** 문서에서 찾은 자리(docs/SCREENS.md §9.8). */

import type { Node } from "@tiptap/pm/model";
import { markRuns } from "../formatting/markRuns.js";
import { markType } from "../formatting/schema.js";
import { type FoldedText, foldText, type Range, rangesOf } from "./foldedText.js";

/** 글이 든 블록 하나. 자리는 블록 안에서 센다. */
export interface TextBlock {
  /** 줄바꿈은 `\n` 한 글자다. 그래서 글의 자리가 문서의 자리와 나란하다. */
  text: string;
  folded: FoldedText;
  /** 루비 하나가 덮은 글. */
  rubies: readonly Range[];
  /** 각주의 참조 표시. */
  footnotes: readonly Range[];
}

export interface PlacedBlock {
  /** 블록의 첫 글자가 문서에서 있는 자리. */
  start: number;
  block: TextBlock;
}

/** 찾은 자리 하나. `from` 과 `to` 는 문서의 자리다. */
export interface Place extends Range, PlacedBlock {}

/** ProseMirror 는 바뀌지 않은 노드를 그대로 쓴다. 고친 문단만 다시 읽는다. */
const read = new WeakMap<Node, TextBlock>();

function textBlock(node: Node): TextBlock {
  let block = read.get(node);
  if (block === undefined) {
    // 마크는 텍스트 노드를 나눌 뿐이라 이어 읽는다.
    const text = node.textBetween(0, node.content.size, undefined, "\n");
    const { schema } = node.type;
    block = {
      ...{ text, folded: foldText(text) },
      rubies: markRuns(node, markType(schema, "ruby")).map(rangeOf),
      footnotes: markRuns(node, markType(schema, "footnote")).map(rangeOf),
    };
    read.set(node, block);
  }
  return block;
}

const rangeOf = ({ from, to }: Range): Range => ({ from, to });

/** 글이 든 블록 전부. 문서의 순서대로다. */
export function blocksIn(doc: Node): PlacedBlock[] {
  const blocks: PlacedBlock[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) {
      return true;
    }
    blocks.push({ start: position + 1, block: textBlock(node) });
    return false;
  });
  return blocks;
}

/** `query` 가 나오는 자리. `query` 는 `queryFrom` 이 준 것이다. */
export const placesIn = (blocks: readonly PlacedBlock[], query: string): Place[] =>
  query === ""
    ? []
    : blocks.flatMap(({ start, block }) =>
        rangesOf(block.folded, query).map(({ from, to }) => ({
          ...{ start, block },
          ...{ from: start + from, to: start + to },
        })),
      );

/** 적은 말을 견줄 꼴로 맞춘다. 빈칸뿐이면 비어 있고, 아무것도 찾지 않는다. */
export const queryFrom = (input: string): string =>
  input.trim() === "" ? "" : foldText(input).text;

/** 찾은 말과 앞뒤의 글. */
export interface Context {
  before: string;
  match: string;
  after: string;
}

const BEFORE = 10;
const AFTER = 20;

/** 목록에 보일 앞뒤의 글. 풀어 쓴 한글은 모아서 센다. */
export function contextOf({ from, to, start, block: { text } }: Place): Context {
  const before = charactersIn(text.slice(Math.max(0, from - start - BEFORE * 3), from - start));
  const after = charactersIn(text.slice(to - start, to - start + AFTER * 3));
  return {
    before: before.slice(-BEFORE).join(""),
    match: text.slice(from - start, to - start),
    after: after.slice(0, AFTER).join(""),
  };
}

const charactersIn = (text: string): string[] =>
  Array.from(text.normalize("NFC").replaceAll("\n", " "));

/**
 * 자리마다 이름. 문서의 번호 대신 작가가 본 앞뒤의 글로 가린다. 다른 데를 고쳐 번호가 밀려도 체크를 뺀 자리가 그대로 남는다.
 */
export function keysOf(places: readonly Place[]): string[] {
  const seen = new Map<string, number>();
  return places.map((place) => {
    const { before, match, after } = contextOf(place);
    const context = [before, match, after].join("\n");
    const nth = seen.get(context) ?? 0;
    seen.set(context, nth + 1);
    return `${nth}\n${context}`;
  });
}
