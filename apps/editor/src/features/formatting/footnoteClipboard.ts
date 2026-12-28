/**
 * 각주를 복사하고 붙이는 일. 참조만 옮기면 각주의 글을 잃으므로 복사할 때 블록을 함께 싣는다. 클립보드에 실리므로 다른
 * 챕터나 다른 탭에 붙여도 따라온다.
 */

import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import { isNumber, newId, pairsIn } from "./footnotePairs.js";

const isBlock = ({ type }: Node): boolean => type.name === "footnote_block";
const referenceOf = (node: Node) =>
  node.isText ? node.marks.find(({ type }) => type.name === "footnote") : undefined;

function referencedIn(content: Fragment): Set<string> {
  const ids = new Set<string>();
  content.descendants((node) => {
    const mark = referenceOf(node);
    if (mark !== undefined) {
      ids.add(String(mark.attrs.id));
    }
  });
  return ids;
}

const childrenOf = (content: Fragment): Node[] =>
  Array.from({ length: content.childCount }, (_, index) => content.child(index));

/** 복사한 글이 가리키는 블록을 뒤에 싣는다. */
export function withFootnotes(slice: Slice, doc: Node): Slice {
  const ids = referencedIn(slice.content);
  for (const child of childrenOf(slice.content)) {
    ids.delete(String(child.attrs.id));
  }
  const blocks = pairsIn(doc).blocks.filter(({ id }) => ids.has(id));
  return blocks.length === 0
    ? slice
    : new Slice(
        slice.content.append(Fragment.from(blocks.map(({ node }) => node))),
        slice.openStart,
        0,
      );
}

/**
 * 붙이는 글에서 블록을 떼어 `arriving` 에 둔다. 본문 가운데에는 각주 블록이 들어갈 수 없다. 이 챕터에 같은 각주가 있으면
 * 그것을 함께 가리키고, id 만 같은 다른 각주면 새 id 를 준다.
 */
export function withoutFootnotes(slice: Slice, doc: Node, arriving: Map<string, Node>): Slice {
  arriving.clear();
  const children = childrenOf(slice.content);
  const pasted = children.filter(isBlock);
  if (pasted.length > 0 && pasted.length === children.length) {
    const renewed = pasted.map((node) => withId(node, newId(), new Map()));
    return new Slice(Fragment.from(renewed), slice.openStart, slice.openEnd);
  }
  const referenced = referencedIn(slice.content);
  if (referenced.size === 0 && pasted.length === 0) {
    return slice;
  }

  const paired = pasted.filter(({ attrs }) => referenced.has(attrs.id));
  const ids = freshIds(paired, doc);
  for (const node of paired) {
    const id = ids.get(node.attrs.id) ?? newId();
    arriving.set(id, withId(node, id, ids));
  }
  const body = children.flatMap((node) => {
    if (paired.includes(node)) {
      return [];
    }
    return isBlock(node) ? childrenOf(node.content) : [node];
  });
  const content = pointTo(Fragment.from(body), ids);
  return new Slice(
    content,
    Math.min(slice.openStart, Slice.maxOpen(content).openStart),
    // 이미지로 끝나면 캡션을 열지 않는다. 열면 붙인 자리 뒤의 본문이 캡션에 들어간다.
    pasted.length > 0
      ? Slice.maxOpen(content, false).openEnd
      : Math.min(slice.openEnd, Slice.maxOpen(content).openEnd),
  );
}

/** 붙이는 블록의 id 마다 이 챕터에서 쓸 id. 같은 각주가 이미 있으면 그대로 두어 함께 가리킨다. */
function freshIds(pasted: readonly Node[], doc: Node): Map<string, string> {
  const here = new Map(pairsIn(doc).blocks.map(({ id, node }) => [id, node]));
  return new Map(
    pasted.map((node) => {
      const id = String(node.attrs.id);
      const same = here.get(id);
      return [id, same === undefined || same.eq(node) ? id : newId()];
    }),
  );
}

const withId = (block: Node, id: string, ids: ReadonlyMap<string, string>): Node =>
  block.type.create({ id }, pointTo(block.content, ids));

/** 참조의 id 를 바꾼다. 블록이 함께 오지 않은 참조는 뺀다. 번호는 글자째, 나머지는 표시만 뺀다. */
function pointTo(content: Fragment, ids: ReadonlyMap<string, string>): Fragment {
  return Fragment.from(
    childrenOf(content).flatMap((node) => {
      const mark = referenceOf(node);
      if (mark === undefined) {
        return node.isText ? node : node.copy(pointTo(node.content, ids));
      }
      const others = mark.removeFromSet(node.marks);
      const id = ids.get(String(mark.attrs.id));
      if (id !== undefined) {
        return node.mark(mark.type.create({ id }).addToSet(others));
      }
      return isNumber({ text: node.text ?? "" }) ? [] : node.mark(others);
    }),
  );
}
