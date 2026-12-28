import type { ChapterDoc } from "@epub/chapter";
import { Editor } from "@tiptap/core";
import { type Node, Slice } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { writingExtensions } from "./extensions/index.js";
import type { ImageUrls } from "./imageUrls.js";

/** 원고 편집기를 만든다. 화면에 붙이는 것은 `manuscript.tsx` 다. */
export const createManuscriptEditor = (doc: ChapterDoc, images: ImageUrls): Editor => {
  const editor = new Editor({
    extensions: writingExtensions(images),
    // 타입만 다르다. TipTap 은 `content` 를 고칠 수 있는 배열로 적는다.
    content: doc as object,
    // 켜지 않으면 스키마에 맞지 않는 본문이 오류 없이 빈 글로 열리고, 그 빈 글이 저장된다.
    enableContentCheck: true,
    editorProps: {
      attributes: { "aria-label": "원고", "aria-multiline": "true", class: "manuscript" },
    },
  });
  // 그대로 켜 두면 HTML 을 넣는 명령이 모르는 태그 하나에 통째로 실패한다. 그때는 아는 것만 남기면 된다.
  editor.setOptions({ enableContentCheck: false });
  return editor;
};

/**
 * 글을 통째로 바꾼다. 다른 부분만 바꿔 커서와 나머지 글의 되돌리기를 지킨다. 바꾼 것 자체는 되돌리지 않는다. 되돌리면
 * 다른 곳에서 저장한 글을 모르고 덮는다.
 */
export function replaceDoc(editor: Editor, doc: ChapterDoc): void {
  const next = editor.schema.nodeFromJSON(doc);
  const { state } = editor;
  if (state.doc.eq(next)) {
    return;
  }
  const { tr } = state;
  if (!replaceChanged(tr, next)) {
    tr.step(new ReplaceStep(0, tr.doc.content.size, new Slice(next.content, 0, 0)));
  }
  editor.view.dispatch(tr.setMeta("addToHistory", false));
}

/** 앞뒤의 같은 부분을 남기고 가운데만 바꾼다. 그렇게 할 수 없으면 `tr` 을 그대로 두고 `false` 를 준다. */
function replaceChanged(tr: Transaction, next: Node): boolean {
  const start = tr.doc.content.findDiffStart(next.content);
  const end = tr.doc.content.findDiffEnd(next.content);
  if (start === null || end === null) {
    return false;
  }
  // 되풀이되는 글이면 앞에서 본 자리와 뒤에서 본 자리가 엇갈린다.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const step = new ReplaceStep(start, end.a + overlap, next.slice(start, end.b + overlap));
  const { doc } = step.apply(tr.doc);
  if (!doc?.eq(next)) {
    return false;
  }
  tr.step(step);
  return true;
}

/** 조합 중인 글자가 끝난 뒤에 부른다. 조합하는 동안 글을 바꾸면 조합이 끊긴다. */
export function afterComposition(editor: Editor, run: () => void): void {
  if (editor.view.composing) {
    // ProseMirror 가 마지막 글자를 문서에 넣은 뒤여야 한다.
    editor.view.dom.addEventListener(
      "compositionend",
      () => setTimeout(() => afterComposition(editor, run)),
      { once: true },
    );
  } else {
    run();
  }
}
