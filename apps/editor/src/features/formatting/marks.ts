/** 글자 서식을 켜고 끄고 지우는 일(docs/SCREENS.md §9.3). */

import type { Editor } from "@tiptap/core";
import { textIn } from "./markRuns.js";
import { markType } from "./schema.js";

/** 「글자 서식 지우기」가 지우는 것. 루비, 링크, 각주는 읽기와 주소와 글을 잃으므로 저마다의 버튼으로 뺀다. */
const PLAIN_MARKS = [
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "superscript",
  "subscript",
] as const;

/** TipTap 은 커서 자리에 다른 첨자가 켜져 있으면 새 첨자를 켜지 않아 먼저 끈다. */
export const toggleScript = (editor: Editor, name: "superscript" | "subscript"): boolean =>
  editor
    .chain()
    .unsetMark(name === "superscript" ? "subscript" : "superscript")
    .toggleMark(name)
    .run();

export function clearMarks({ state, view }: Editor): void {
  const range = textIn(state.doc, state.selection);
  if (range === null) {
    return;
  }
  const { tr } = state;
  for (const name of PLAIN_MARKS) {
    tr.removeMark(range.from, range.to, markType(state.schema, name));
  }
  view.dispatch(tr);
}
