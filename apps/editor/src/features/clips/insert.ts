/** 상용구와 특수문자를 원고의 커서 자리에 넣는 일(docs/SCREENS.md §9.10). */

import type { ChapterDoc } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { type Fragment, Slice } from "@tiptap/pm/model";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { newId } from "../formatting/footnotePairs.js";
import { afterComposition } from "../writing/manuscriptEditor.js";

/** 상용구를 넣고 원고로 초점을 옮긴다. 되돌리기 한 번으로 빠진다. */
export function insertClip(editor: Editor, doc: ChapterDoc): void {
  settle(editor, () => {
    const { state, view } = editor;
    const { content } = state.schema.nodeFromJSON(withNewFootnotes(doc));
    let slice = Slice.maxOpen(content);
    // 붙여 넣을 때처럼 각주 블록을 떼어 챕터 끝에 놓고 번호를 다시 매긴다.
    view.someProp("transformPasted", (transform) => {
      slice = transform(slice, view, false);
    });
    const { tr } = state;
    if (!replaceEmptyLine(state, tr, slice.content)) {
      tr.replaceSelection(slice);
    }
    view.dispatch(closeHistory(tr).scrollIntoView());
    // 바로 이어 친 글과 함께 되돌아가지 않게 한다.
    view.dispatch(closeHistory(view.state.tr));
    view.focus();
  });
}

/** 글자를 넣는다. 둘레의 서식을 따르고 고른 글은 바꾼다. 창의 밖에 있던 초점은 원고로 옮긴다. */
export function insertCharacter(editor: Editor, character: string, panel: Element | null): void {
  settle(editor, () => {
    editor.view.dispatch(editor.state.tr.insertText(character).scrollIntoView());
    if (!panel?.contains(document.activeElement)) {
      editor.view.focus();
    }
  });
}

/** 조합 중인 글자를 끝낸 뒤에 부른다. 원고에서 초점을 떼면 입력기가 그 글자를 확정한다. */
function settle(editor: Editor, run: () => void): void {
  const { view } = editor;
  const isComposing = view.composing;
  afterComposition(editor, run);
  if (isComposing) {
    view.dom.blur();
  }
}

/**
 * 빈 줄에서는 그 문단을 상용구로 바꾼다. 그냥 붙이면 첫 문단의 글만 옮겨져 정렬을 잃는다. 장면 전환으로 끝나면 빈 문단을
 * 남겨 이어 쓸 수 있게 한다. 그 자리에 둘 수 없는 글이면 `false` 다.
 */
function replaceEmptyLine(
  { selection: { $from, empty } }: EditorState,
  tr: Transaction,
  content: Fragment,
): boolean {
  const { parent, depth } = $from;
  if (!(empty && parent.type.name === "paragraph" && parent.content.size === 0)) {
    return false;
  }
  const index = $from.index(-1);
  const keepsLine = content.lastChild?.type.name === "horizontal_rule";
  if (!$from.node(-1).canReplace(index, keepsLine ? index : index + 1, content)) {
    return false;
  }
  const start = $from.before(depth);
  tr.replaceWith(start, keepsLine ? start : $from.after(depth), content);
  const end = start + content.size;
  tr.setSelection(
    keepsLine ? TextSelection.create(tr.doc, end + 1) : TextSelection.near(tr.doc.resolve(end), -1),
  );
  return true;
}

/** 넣을 때마다 새 각주다. 같은 상용구를 두 번 넣어도 하나를 고치면 다른 것이 바뀌지 않는다. */
function withNewFootnotes(doc: ChapterDoc): ChapterDoc {
  const ids = new Map<string, string>();
  const renew = (id: string) => {
    const renewed = ids.get(id) ?? newId();
    ids.set(id, renewed);
    return renewed;
  };
  return JSON.parse(JSON.stringify(doc), (_, value) =>
    value?.type === "footnote" || value?.type === "footnote_block"
      ? { ...value, attrs: { id: renew(value.attrs.id) } }
      : value,
  );
}
