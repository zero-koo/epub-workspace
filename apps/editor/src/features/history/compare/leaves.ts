/** 본문을 글이 든 블록의 한 줄로 펴고 다시 묶는다. 인용이나 목록으로 감싸기만 해도 글은 같은 글로 맞는다. */

import type { Block, Heading, HorizontalRule, Image, Inline, Paragraph } from "@epub/chapter";
import { itemAt } from "./itemAt.js";

/** 블록을 감싼 것 하나. 같은 것을 감쌌는지는 객체가 같은지로 안다. */
export interface Box {
  type: "blockquote" | "ordered_list" | "bullet_list" | "list_item";
  attrs?: { start: number };
}

export interface Leaf {
  block: Paragraph | Heading | HorizontalRule | Image;
  /** 밖의 것부터. */
  boxes: readonly Box[];
  /** 서식을 뺀 내용. 같으면 같은 글이다. */
  key: string;
  /** 두 글자씩 자른 조각마다의 수. 글이 얼마나 비슷한지 잰다. */
  grams: ReadonlyMap<string, number>;
  size: number;
}

/** 이미지는 글이 없어도 맞출 만한 것이다. */
const IMAGE_SIZE = 20;
const DIGITS = /^\d+$/u;
const NOT_WORD = /[^\p{L}\p{N}]+/gu;

export function leavesOf(blocks: readonly Block[], boxes: readonly Box[] = []): Leaf[] {
  return blocks.flatMap((block) => {
    switch (block.type) {
      case "blockquote":
        return leavesOf(block.content, [...boxes, { type: block.type }]);
      case "ordered_list":
      case "bullet_list": {
        const list: Box =
          block.type === "ordered_list"
            ? { type: block.type, attrs: block.attrs }
            : { type: block.type };
        return block.content.flatMap(({ type, content }) =>
          leavesOf(content, [...boxes, list, { type }]),
        );
      }
      default:
        return [leafOf(block, boxes)];
    }
  });
}

function leafOf(block: Leaf["block"], boxes: readonly Box[]): Leaf {
  if (block.type === "horizontal_rule") {
    return { block, boxes, key: "\0rule", grams: new Map(), size: 0 };
  }
  if (block.type === "image") {
    return {
      block,
      boxes,
      key: `\0image${block.attrs.src}`,
      grams: new Map(),
      size: IMAGE_SIZE,
    };
  }
  const inlines = block.content ?? [];
  const key = inlines.map(inlineKey).join("");
  // 각주의 이름은 본문보다 길 수 있어 비슷한지 잴 때는 뺀다.
  const grams = gramsOf(
    inlines.map((inline) => (footnoteOf(inline) === undefined ? inlineKey(inline) : "")).join(""),
  );
  return {
    block,
    boxes,
    key,
    grams,
    size: [...grams.values()].reduce((total, count) => total + count, 0),
  };
}

/** 번호로 된 각주 표시는 가리키는 각주가 같으면 같은 글이다. 번호는 편집기가 다시 매긴다. */
export const footnoteOf = (inline: Inline): string | undefined =>
  inline.type === "text" && DIGITS.test(inline.text)
    ? inline.marks?.find((mark) => mark.type === "footnote")?.attrs.id
    : undefined;

function inlineKey(inline: Inline): string {
  if (inline.type === "hard_break") {
    return "\n";
  }
  const footnote = footnoteOf(inline);
  return footnote === undefined ? inline.text : `\0${footnote}\0`;
}

/** 글자와 숫자만 본다. 「……」처럼 부호뿐인 글은 부호를 본다. */
function gramsOf(text: string): Map<string, number> {
  const words = text.replace(NOT_WORD, "") || text.replace(/\s+/gu, "");
  const grams = new Map<string, number>();
  if (words !== "") {
    const framed = `^${words}$`;
    for (let at = 0; at < framed.length - 1; at += 1) {
      const gram = framed.slice(at, at + 2);
      grams.set(gram, (grams.get(gram) ?? 0) + 1);
    }
  }
  return grams;
}

/** 글이 든 블록과 그것을 감싼 것. */
export interface Boxed<Node> {
  node: Node;
  boxes: readonly Box[];
}

/** 이웃한 것을 같은 것이 감쌌으면 함께 묶는다. */
export function rebuild<Node>(
  items: readonly Boxed<Node>[],
  wrap: (box: Box, content: Node[]) => Node,
  depth = 0,
): Node[] {
  const nodes: Node[] = [];
  let at = 0;
  while (at < items.length) {
    const { node, boxes } = itemAt(items, at);
    const box = boxes[depth];
    let end = at + 1;
    if (box === undefined) {
      nodes.push(node);
    } else {
      while (items[end]?.boxes[depth] === box) {
        end += 1;
      }
      nodes.push(wrap(box, rebuild(items.slice(at, end), wrap, depth + 1)));
    }
    at = end;
  }
  return nodes;
}
