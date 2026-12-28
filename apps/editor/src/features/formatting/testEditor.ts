/** 단위 테스트가 쓰는 원고 편집기. 집필 화면이 쓰는 것과 같은 확장으로 만든다. */

import { type ChapterDoc, normalize, validateShape } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import { afterEach } from "vitest";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";

const opened: Editor[] = [];
afterEach(() => {
  for (const editor of opened.splice(0)) {
    editor.destroy();
  }
});

/** 스키마에 맞지 않는 본문이면 던진다. */
export function open(...content: readonly object[]): Editor {
  const editor = createManuscriptEditor(
    { type: "doc", content } as unknown as ChapterDoc,
    createImageUrls(() => Promise.resolve([])),
  );
  opened.push(editor);
  return editor;
}

/** 저장할 문서. 서버가 거절할 모양이면 던진다. */
export const saved = ({ state }: Editor): unknown[] =>
  JSON.parse(JSON.stringify(normalize(validateShape(state.doc.toJSON())))).content;

/** 글을 찾아 고른다. */
export function select(editor: Editor, text: string): void {
  let found = -1;
  editor.state.doc.descendants((node, position) => {
    const at = node.isTextblock ? node.textContent.indexOf(text) : -1;
    if (found < 0 && at >= 0) {
      found = position + 1 + at;
    }
  });
  if (found < 0) {
    throw new Error("고를 글이 없다");
  }
  editor.commands.setTextSelection({ from: found, to: found + text.length });
}

/** 글자를 하나씩 친다. 입력 규칙이 듣는다. */
export function type(editor: Editor, text: string): void {
  const { view } = editor;
  for (const letter of text) {
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(letter, from, to);
    if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, letter, deflt))) {
      view.dispatch(deflt());
    }
  }
}

/** 키 하나를 누른다. 확장이 맡은 키만 듣는다. */
export function press(editor: Editor, key: string): void {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
}

/** 붙여 넣는다. jsdom 에는 `ClipboardEvent` 가 없다. */
export function paste({ view }: Editor, html: string, ...files: readonly File[]): void {
  send(view, { "text/html": html }, files);
}

/** 글자만 붙여 넣는다. */
export const pasteText = ({ view }: Editor, text: string): void =>
  send(view, { "text/plain": text }, []);

function send(
  { dom }: Editor["view"],
  data: Partial<Record<string, string>>,
  files: readonly File[],
): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const getData = (kind: string) => data[kind] ?? "";
  dom.dispatchEvent(Object.assign(event, { clipboardData: { getData, files } }));
}
