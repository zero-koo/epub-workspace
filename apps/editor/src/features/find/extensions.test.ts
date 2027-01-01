// @vitest-environment jsdom
import type { ChapterDoc } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import { array, assert, constantFrom, nat, property, record } from "fast-check";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeBody } from "../writing/body.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor, replaceDoc } from "../writing/manuscriptEditor.js";
import { clearSearch, foundOf, MAX_MARKS, searchFor, showCurrent, stepTo } from "./extensions.js";

const images = createImageUrls(() => Promise.resolve([]));
const scrollIntoView = vi.fn();
let editor: Editor;

const paragraphs = (...written: string[]): ChapterDoc =>
  ({
    type: "doc",
    content: written.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  }) as unknown as ChapterDoc;

function open(doc: ChapterDoc): void {
  editor = createManuscriptEditor(doc, images);
  document.body.append(editor.view.dom);
}

const textOf = ({ from, to }: { from: number; to: number }) =>
  editor.state.doc.textBetween(from, to);
const texts = () => foundOf(editor).matches.map(textOf);
const place = () => `${foundOf(editor).current + 1} / ${foundOf(editor).matches.length}`;
/** 화면에 표시된 글. 마크에 걸치면 조각으로 나뉜다. */
const shown = (name: string) =>
  [...editor.view.dom.querySelectorAll(`.${name}`)].map(({ textContent }) => textContent).join("");

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => editor.destroy());

it("NFD 로 저장된 본문에서 NFC 로 친 말을 찾아 원래 글자에 표시한다", () => {
  const written = "각주와 한글".normalize("NFD");
  open(paragraphs(`${written} 끝`));
  searchFor(editor, "한글");
  expect(texts()).toEqual(["한글".normalize("NFD")]);
  expect(shown("bg-found-current")).toBe("한글".normalize("NFD"));
});

it("여러 마크에 걸친 말을 찾고, 저장되는 문서는 바뀌지 않는다", () => {
  const doc: ChapterDoc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "봄" },
          { type: "text", text: "밤에", marks: [{ type: "bold" }] },
          { type: "text", text: " 만난", marks: [{ type: "bold" }, { type: "italic" }] },
          { type: "text", text: " 사람" },
        ],
      },
    ],
  };
  open(doc);
  const onUpdate = vi.fn();
  editor.on("update", onUpdate);
  const before = editor.state.doc;

  searchFor(editor, "봄밤에 만난 사");
  stepTo(editor, 1);
  expect(texts()).toEqual(["봄밤에 만난 사"]);
  expect(shown("bg-found-current")).toBe("봄밤에 만난 사");
  expect(editor.state.doc).toBe(before);
  expect(JSON.parse(writeBody(editor))).toEqual(doc);
  // 자동 저장은 이것을 듣는다.
  expect(onUpdate).not.toHaveBeenCalled();
});

it("문단과 줄바꿈을 넘어서는 찾지 않는다. 캡션, 각주, 목록 안은 찾는다", () => {
  open({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "봄" },
          { type: "hard_break" },
          { type: "text", text: "밤" },
        ],
      },
      {
        type: "image",
        attrs: { src: "asset", alt: "봄밤" },
        content: [{ type: "text", text: "캡션 봄밤" }],
      },
      {
        type: "bullet_list",
        content: [
          {
            type: "list_item",
            content: [{ type: "paragraph", content: [{ type: "text", text: "목록 봄밤" }] }],
          },
        ],
      },
      {
        type: "footnote_block",
        attrs: { id: "a" },
        content: [{ type: "paragraph", content: [{ type: "text", text: "각주 봄밤" }] }],
      },
    ],
  });
  searchFor(editor, "봄밤");
  expect(texts()).toEqual(["봄밤", "봄밤", "봄밤"]);
});

it("커서 뒤의 첫 자리부터 보고, 앞뒤로 옮기고, 끝에서는 돈다", () => {
  open(paragraphs("하나", "하나", "하나"));
  editor.commands.setTextSelection(3);
  searchFor(editor, "하나");
  expect(place()).toBe("2 / 3");
  stepTo(editor, 1);
  expect(place()).toBe("3 / 3");
  stepTo(editor, 1);
  expect(place()).toBe("1 / 3");
  stepTo(editor, -1);
  expect(place()).toBe("3 / 3");
});

it("옮기면 그 자리를 보이고 커서를 찾은 말 뒤에 둔다", () => {
  open(paragraphs("하나", "둘", "하나"));
  searchFor(editor, "하나");
  stepTo(editor, 1);
  const match = foundOf(editor).matches[1]!;
  expect(editor.state.selection.empty).toBe(true);
  expect(editor.state.selection.from).toBe(match.to);
  expect(scrollIntoView.mock.contexts).toEqual([
    editor.view.dom.querySelector(".bg-found-current"),
  ]);
});

it("찾는 말을 고쳐도 보던 자리에서 이어 찾는다", () => {
  open(paragraphs("한밤", "한낮", "한밤", "한낮"));
  searchFor(editor, "한");
  stepTo(editor, 1);
  stepTo(editor, 1);
  searchFor(editor, "한낮");
  expect(place()).toBe("2 / 2");
});

it("한글을 조합하는 동안 찾는 말이 잠깐 맞지 않아도 첫 자리를 건너뛰지 않는다", () => {
  open(paragraphs("봄밤 하나", "멀리 보다", "봄밤 셋"));
  for (const query of ["ㅂ", "보", "봄", "봄ㅂ", "봄바", "봄밤"]) {
    searchFor(editor, query);
    showCurrent(editor);
  }
  expect(place()).toBe("1 / 2");
  searchFor(editor, "");
  searchFor(editor, "봄밤");
  expect(place()).toBe("1 / 2");
});

it("작가가 커서를 옮기면 다음에 찾는 말은 거기부터 찾는다", () => {
  open(paragraphs("한밤", "한낮", "한밤", "한낮"));
  searchFor(editor, "한");
  showCurrent(editor);
  editor.commands.setTextSelection(9);
  expect(place()).toBe("1 / 4");
  searchFor(editor, "한밤");
  expect(place()).toBe("2 / 2");
});

it("찾은 것이 없는 동안 앞에 글이 늘어도 커서부터 찾는다", () => {
  open(paragraphs("처음", "끝"));
  editor.commands.setTextSelection(5);
  searchFor(editor, "하나");
  const { tr } = editor.state;
  editor.view.dispatch(tr.insertText(" 하나 하나", 6).insertText("하나 다음에 길게 들어온 글 ", 1));
  expect(place()).toBe("2 / 3");
});

it("글을 어떻게 고쳐도 표시가 찾은 자리와 같다", async () => {
  const text = array(constantFrom("하", "나", "하나", " "), { maxLength: 6 }).map((parts) =>
    parts.join(""),
  );
  const edit = record({ at: nat(), length: nat(8), text });
  await assert(
    property(array(text, { minLength: 1, maxLength: 4 }), array(edit), (written, edits) => {
      open(paragraphs(...written.map((part) => `${part}.`)));
      try {
        searchFor(editor, "하나");
        for (const { at, length, text: added } of edits) {
          const { size } = editor.state.doc.content;
          const from = 1 + (at % (size - 1));
          const to = Math.min(from + length, size - 1);
          editor.view.dispatch(editor.state.tr.insertText(added, from, Math.max(from, to)));
          stepTo(editor, 1);
          const { matches, current, marks } = foundOf(editor);
          const marked = marks.find().map(({ from: start, to: end, spec }) => ({
            ...{ from: start, to: end, isCurrent: spec.isCurrent },
          }));
          marked.sort((a, b) => a.from - b.from);
          expect(marked).toEqual(
            matches.map((match, index) => ({
              from: match.from,
              to: match.to,
              isCurrent: index === current,
            })),
          );
          expect(matches.map(textOf)).toEqual(matches.map(() => "하나"));
        }
      } finally {
        editor.destroy();
      }
    }),
  );
});

it("글을 고치면 다시 찾고 보던 자리를 지킨다", () => {
  open(paragraphs("하나", "하나", "하나"));
  searchFor(editor, "하나");
  stepTo(editor, 1);
  editor.commands.insertContentAt(1, "하나 ");
  expect(place()).toBe("3 / 4");
  replaceDoc(editor, paragraphs("둘"));
  expect(place()).toBe("0 / 0");
});

it("찾은 것이 아주 많으면 모두 세고, 지금 자리의 둘레만 표시한다", () => {
  const count = MAX_MARKS * 2;
  open(paragraphs("하 ".repeat(count)));
  searchFor(editor, "하");
  expect(place()).toBe(`1 / ${count}`);
  const marked = () => editor.view.dom.querySelectorAll(".bg-found, .bg-found-current");
  expect(marked()).toHaveLength(MAX_MARKS);
  expect(marked()[0]?.className).toContain("bg-found-current");

  stepTo(editor, -1);
  expect(place()).toBe(`${count} / ${count}`);
  expect(marked()).toHaveLength(MAX_MARKS);
  expect(marked()[MAX_MARKS - 1]?.className).toContain("bg-found-current");
});

it("찾은 것이 없거나 찾는 말이 비면 옮기지 않는다", () => {
  open(paragraphs("하나"));
  for (const query of ["둘", "", "  "]) {
    searchFor(editor, query);
    stepTo(editor, 1);
    showCurrent(editor);
    expect(place()).toBe("0 / 0");
  }
  expect(scrollIntoView).not.toHaveBeenCalled();
});

it("찾기를 끝내면 표시가 사라지고, 없어진 원고에서도 오류가 없다", () => {
  open(paragraphs("하나"));
  searchFor(editor, "하나");
  clearSearch(editor);
  expect(shown("bg-found-current")).toBe("");
  editor.destroy();
  expect(() => clearSearch(editor)).not.toThrow();
});
