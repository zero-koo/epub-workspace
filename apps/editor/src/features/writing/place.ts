import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";

const PLACE = /^\d+(?:\.\d+)*$/u;

/** 가져오기 경고의 `location`(`"3.0.1"`)이 가리키는 자리. `content` 를 따라간 번호다. 맞지 않으면 `null` 이다. */
export function positionOf(doc: Node, at: string): number | null {
  if (!PLACE.test(at)) {
    return null;
  }
  let node = doc;
  let position = 0;
  for (const index of at.split(".").map(Number)) {
    const child = node.maybeChild(index);
    if (child === null) {
      return null;
    }
    for (const before of node.children.slice(0, index)) {
      position += before.nodeSize;
    }
    node = child;
    if (!node.isLeaf) {
      position += 1;
    }
  }
  return position;
}

/** 커서를 `at` 이 가리키는 자리로 옮기고 원고에 초점을 둔다. 맞지 않으면 처음이다. */
export function placeCursor(editor: Editor, at: string): void {
  editor
    .chain()
    .command(({ tr }) => {
      const position = positionOf(tr.doc, at);
      tr.setSelection(
        position === null ? Selection.atStart(tr.doc) : Selection.near(tr.doc.resolve(position)),
      );
      return true;
    })
    .focus()
    .scrollIntoView()
    .run();
}
