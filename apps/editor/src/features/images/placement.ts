/** 이미지가 들어갈 자리와 고른 이미지. */

import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node, NodeType, ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, NodeSelection } from "@tiptap/pm/state";

const IMAGE = "image";

export const isImage = (node: Node): boolean => node.type.name === IMAGE;

export function imageType({ schema }: Pick<EditorState, "schema">): NodeType {
  const type = schema.nodes[IMAGE];
  if (type === undefined) {
    throw new Error("스키마에 이미지가 없다");
  }
  return type;
}

/**
 * `position` 에서 가장 가까운, 이미지를 넣을 수 있는 자리. 문단의 처음이면 그 앞, 아니면 그 뒤다. 쓰던 문단을 둘로
 * 나누지 않는다.
 */
export function imagePlace(doc: Node, position: number, type: NodeType): number {
  const $position = doc.resolve(position);
  for (let { depth } = $position; depth >= 0; depth -= 1) {
    const place = placeAt($position, depth, type);
    if (place !== null) {
      return place;
    }
  }
  // 각주 블록 사이다. 본문의 끝에 넣는다.
  let end = 0;
  doc.forEach((node, offset, index) => {
    if (doc.canReplaceWith(index + 1, index + 1, type)) {
      end = offset + node.nodeSize;
    }
  });
  return end;
}

/** `depth` 의 노드가 이미지를 받으면 그 안의 자리. */
function placeAt($position: ResolvedPos, depth: number, type: NodeType): number | null {
  const parent = $position.node(depth);
  const index = $position.index(depth);
  const accepts = (at: number) => !parent.inlineContent && parent.canReplaceWith(at, at, type);
  if (depth === $position.depth) {
    return accepts(index) ? $position.pos : null;
  }
  const isAtStart = $position.parentOffset === 0 && !isImage($position.parent);
  if (isAtStart && accepts(index)) {
    return $position.before(depth + 1);
  }
  return accepts(index + 1) ? $position.after(depth + 1) : null;
}

/** 커서 자리에 이미지를 넣는다. 커서는 쓰던 글에 그대로 있다. */
export function insertImage(editor: Editor, assetId: string): void {
  const { state } = editor;
  const type = imageType(state);
  const { tr } = state;
  tr.insert(
    imagePlace(tr.doc, state.selection.to, type),
    type.create({ src: assetId, alt: "" }),
  ).scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
}

/** 이미지 하나를 고른 상태면 그 이미지다. */
export function selectedImage({ selection }: EditorState): Node | null {
  return selection instanceof NodeSelection && isImage(selection.node) ? selection.node : null;
}

export function setAlt(editor: Editor, alt: string): void {
  const { state } = editor;
  if (selectedImage(state) !== null) {
    editor.view.dispatch(state.tr.setNodeAttribute(state.selection.from, "alt", alt));
  }
}
