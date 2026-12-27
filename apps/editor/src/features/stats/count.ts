/** 챕터의 글을 센다(docs/SCREENS.md §9.9). 서버의 셈(`packages/backend/convex/lib/chapterBody.ts`)과 같다. */

import type { Node } from "@tiptap/pm/model";
import { charactersOf } from "../writing/editorValue.js";

export interface Counts {
  characters: number;
  charactersWithoutSpaces: number;
  words: number;
  /** 글이 있는 문단. 줄을 띄우려고 비운 문단은 세지 않는다. */
  paragraphs: number;
  images: number;
}

const WORD = /\S+/gu;
const SPACE = /\s/gu;

/** ProseMirror 는 바뀌지 않은 노드를 그대로 쓴다. 고친 문단만 다시 센다. */
const counted = new WeakMap<Node, Counts>();

/** 같은 노드에는 같은 객체를 준다. */
export function countsOf(node: Node): Counts {
  let counts = counted.get(node);
  if (counts === undefined) {
    counts = node.isTextblock ? countBlock(node) : countChildren(node);
    counted.set(node, counts);
  }
  return counts;
}

function countBlock(block: Node): Counts {
  // 마크는 단어를 나누지 않고 줄바꿈은 나눈다.
  const text = block.textBetween(0, block.content.size, undefined, " ");
  const breaks = block.children.filter(({ isText }) => !isText).length;
  const characters = charactersOf(block);
  const words = text.match(WORD)?.length ?? 0;
  return {
    characters,
    charactersWithoutSpaces: characters - ((text.match(SPACE)?.length ?? 0) - breaks),
    words,
    paragraphs: block.type.name === "paragraph" && words > 0 ? 1 : 0,
    images: block.type.name === "image" ? 1 : 0,
  };
}

function countChildren(node: Node): Counts {
  const sum = { characters: 0, charactersWithoutSpaces: 0, words: 0, paragraphs: 0, images: 0 };
  for (const child of node.children) {
    const counts = countsOf(child);
    sum.characters += counts.characters;
    sum.charactersWithoutSpaces += counts.charactersWithoutSpaces;
    sum.words += counts.words;
    sum.paragraphs += counts.paragraphs;
    sum.images += counts.images;
  }
  return sum;
}
