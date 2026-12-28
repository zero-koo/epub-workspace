// @vitest-environment jsdom
import type { ChapterDoc } from "@epub/chapter";
import { afterEach, describe, expect, it } from "vitest";
import { createImageUrls } from "./imageUrls.js";
import { createManuscriptEditor } from "./manuscriptEditor.js";
import { placeCursor, positionOf } from "./place.js";

const DOC: ChapterDoc = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "첫 문단" }] },
    {
      type: "image",
      attrs: { src: "a1", alt: "" },
      content: [{ type: "text", text: "캡션" }],
    },
    {
      type: "bullet_list",
      content: [
        {
          type: "list_item",
          content: [{ type: "paragraph", content: [{ type: "text", text: "항목" }] }],
        },
      ],
    },
  ],
};

const images = createImageUrls((ids) => Promise.resolve(ids.map(() => "")));
let editor = createManuscriptEditor(DOC, images);
afterEach(() => {
  editor.destroy();
  editor = createManuscriptEditor(DOC, images);
});

describe("경고가 가리키는 자리", () => {
  it.each([
    ["0", "첫 문단"],
    ["1", "캡션"],
    ["2.0.0", "항목"],
    ["2.0.0.0", "항목"],
  ])("%s 는 「%s」의 처음이다", (at, text) => {
    placeCursor(editor, at);
    const { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe(text);
    expect($from.parentOffset).toBe(0);
  });

  it.each(["9", "0.5", "", "a.b", "-1", "2.0.0.0.0"])("맞지 않는 %j 는 처음이다", (at) => {
    expect(positionOf(editor.state.doc, at)).toBeNull();
    placeCursor(editor, at);
    expect(editor.state.selection.from).toBe(1);
  });
});
