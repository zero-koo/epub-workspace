// @vitest-environment jsdom
import { normalize, validateShape } from "@epub/chapter";
import type { Editor, JSONContent } from "@tiptap/core";
import { Transform } from "@tiptap/pm/transform";
import { array, assert, constantFrom, property, record, subarray } from "fast-check";
import { describe, expect, it } from "vitest";
import { open, saved, type } from "../formatting/testEditor.js";
import { blocksIn, contextOf, keysOf, type Place, placesIn, queryFrom } from "./places.js";
import { effectOf, replaceInEditor, replacePlaces } from "./replace.js";

type Mark = NonNullable<JSONContent["marks"]>[number];
const text = (written: string, ...marks: Mark[]) => ({
  ...{ type: "text", text: written },
  ...(marks.length > 0 && { marks }),
});
const paragraph = (...content: object[]) => ({ type: "paragraph", content });
const bold = { type: "bold" };
const italic = { type: "italic" };
const ruby = (reading: string) => ({ type: "ruby", attrs: { reading } });
const link = { type: "link", attrs: { href: "https://example.com/" } };
const reference = { type: "footnote", attrs: { id: "n1" } };
const note = {
  type: "footnote_block",
  attrs: { id: "n1" },
  content: [paragraph(text("각주의 글"))],
};

const placesOf = (editor: Editor, query: string): Place[] =>
  placesIn(blocksIn(editor.state.doc), queryFrom(query));
const effects = (editor: Editor, query: string, replacement: string) =>
  placesOf(editor, query).map((place) => effectOf(place, replacement));
/** 모두 바꾸고 저장될 글을 준다. */
function replaceAll(editor: Editor, query: string, replacement: string): unknown[] {
  replaceInEditor(editor, placesOf(editor, query), replacement);
  return saved(editor);
}

describe("서식에 걸친 말 바꾸기", () => {
  it("달라지지 않는 글자는 제 서식을 지키고, 새 글자는 바뀌는 첫 글자의 서식을 받는다", () => {
    const editor = open(
      paragraph(text("서", bold), text("윤", italic), text("은 서"), text("윤", bold)),
    );
    expect(replaceAll(editor, "서윤", "서연")).toEqual([
      paragraph(text("서", bold), text("연", italic), text("은 서"), text("연", bold)),
    ]);
    expect(replaceAll(editor, "서연은", "김하늘")).toEqual([
      paragraph(text("김하늘", bold), text(" 서"), text("연", bold)),
    ]);
  });

  it("정렬한 문단과 제목의 정렬, 걸친 첨자가 남는다", () => {
    const superscript = { type: "superscript" };
    const subscript = { type: "subscript" };
    const aligned = (block: string, attrs: object, ...content: object[]) => ({
      ...{ type: block, attrs, content },
    });
    const editor = open(
      aligned("paragraph", { align: "center" }, text("서"), text("윤", superscript), text("은")),
      aligned("heading", { level: 2, align: "right" }, text("서윤", subscript)),
    );
    expect(replaceAll(editor, "서윤", "서연")).toEqual([
      aligned("paragraph", { align: "center" }, text("서"), text("연", superscript), text("은")),
      aligned("heading", { level: 2, align: "right" }, text("서연", subscript)),
    ]);
  });

  it("글자를 더하기만 하면 찾은 말의 이웃 글자를 따르고 링크도 이어진다", () => {
    const editor = open(paragraph(text("서윤", bold, link), text("은")));
    expect(replaceAll(editor, "서윤", "서윤이")).toEqual([
      paragraph(text("서윤이", bold, link), text("은")),
    ]);
  });

  it("링크가 걸친 말을 바꿔도 링크가 남는다", () => {
    const editor = open(paragraph(text("서"), text("윤", link), text("은")));
    expect(replaceAll(editor, "서윤", "하늘")).toEqual([paragraph(text("하늘", link), text("은"))]);
  });

  it("루비가 덮은 글자를 바꾸면 그 루비를 빼고, 덮이지 않은 글자만 바꾸면 남긴다", () => {
    const editor = open(paragraph(text("武林", ruby("무림")), text("의 武林", bold)));
    expect(effects(editor, "武林의", "武林에")).toEqual([{ kind: "change", dropsRuby: false }]);
    expect(replaceAll(editor, "武林의", "武林에")).toEqual([
      paragraph(text("武林", ruby("무림")), text("에 武林", bold)),
    ]);
    expect(effects(editor, "武", "文")).toEqual([
      { kind: "change", dropsRuby: true },
      { kind: "change", dropsRuby: false },
    ]);
    expect(replaceAll(editor, "武", "文")).toEqual([
      paragraph(text("文林"), text("에 文林", bold)),
    ]);
  });

  it("각주 표시가 바뀌는 글에 끼면 그대로 두고, 옆의 글만 바뀌면 각주를 지킨다", () => {
    const editor = open(paragraph(text("서윤"), text("1", reference), text("은 서윤")), note);
    expect(effects(editor, "윤1은", "연은")).toEqual([{ kind: "footnote" }]);
    const before = saved(editor);
    expect(replaceAll(editor, "윤1은", "연은")).toEqual(before);
    expect(replaceAll(editor, "서윤", "서연이")).toEqual([
      paragraph(text("서연이"), text("1", reference), text("은 서연이")),
      note,
    ]);
    expect(replaceAll(editor, "이1", "1")[1]).toEqual(note);
  });

  it("바꿀 말이 비면 지우고, 글이 남지 않은 문단은 빈 문단이 된다", () => {
    const editor = open(paragraph(text("서윤")), paragraph(text("아, 서윤아")));
    expect(replaceAll(editor, "서윤", "")).toEqual([
      { type: "paragraph" },
      paragraph(text("아, 아")),
    ]);
  });

  it("줄바꿈과 문단을 넘는 말은 찾지 않고, 이미지의 캡션은 바꾼다", () => {
    const image = { type: "image", attrs: { src: "a", alt: "서윤" } };
    const editor = open(
      paragraph(text("서"), { type: "hard_break" }, text("윤 서윤")),
      paragraph(text("서")),
      paragraph(text("윤")),
      { ...image, content: [text("서윤")] },
    );
    expect(replaceAll(editor, "서윤", "서연")).toEqual([
      paragraph(text("서"), { type: "hard_break" }, text("윤 서연")),
      paragraph(text("서")),
      paragraph(text("윤")),
      { ...image, content: [text("서연")] },
    ]);
  });

  it("풀어 쓴 한글(NFD)에서도 바꾸고, 나머지 글자는 풀어 쓴 그대로다", () => {
    const nfd = (written: string) => written.normalize("NFD");
    const editor = open(paragraph(text(nfd("서윤은 걸었다")), text(nfd("서윤"), bold)));
    expect(replaceAll(editor, "서윤", "서연")).toEqual([
      paragraph(text(`서연${nfd("은 걸었다")}`), text("서연", bold)),
    ]);
  });

  it("두 자리로 된 글자를 가르지 않는다", () => {
    const editor = open(paragraph(text("😀", bold), text("끝")));
    expect(replaceAll(editor, "😀", "😁")).toEqual([paragraph(text("😁", bold), text("끝"))]);
  });

  it("대소문자만 다르면 적은 대로 바꾸고, 이미 같은 자리는 바뀌지 않는다고 알린다", () => {
    const editor = open(paragraph(text("epub EPUB")));
    expect(effects(editor, "epub", "EPUB")).toEqual([
      { kind: "change", dropsRuby: false },
      { kind: "same" },
    ]);
    expect(replaceAll(editor, "epub", "EPUB")).toEqual([paragraph(text("EPUB EPUB"))]);
  });
});

it("되돌리기 한 번으로 모두 돌아오고, 앞뒤에 친 글은 따로 돌아온다", () => {
  const editor = open(paragraph(text("서윤과 서윤")), paragraph(text("서윤")));
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  type(editor, "!");
  const typed = saved(editor);
  replaceAll(editor, "서윤", "서연");
  const replaced = saved(editor);
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  type(editor, "?");

  editor.commands.undo();
  expect(saved(editor)).toEqual(replaced);
  editor.commands.undo();
  expect(saved(editor)).toEqual(typed);
  editor.commands.redo();
  expect(saved(editor)).toEqual(replaced);
});

it("어떤 서식이 걸쳐도 고른 곳의 글만 바뀌고, 저장할 수 있는 문서가 남는다", async () => {
  const mark = subarray([bold, italic, ruby("읽기"), link]);
  const piece = record({
    written: constantFrom("서", "윤", "서윤", " ", "윤서", "서윤".normalize("NFD")),
    marks: mark,
  });
  await assert(
    property(
      array(array(piece, { minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 3 }),
      constantFrom("서연", "", "서윤이", "윤", "김하늘"),
      array(constantFrom(true, false), { maxLength: 20 }),
      (written, replacement, picks) => {
        const editor = open(
          ...written.map((pieces) =>
            paragraph(...pieces.map((one) => text(one.written, ...one.marks))),
          ),
        );
        const { doc } = editor.state;
        const picked = placesOf(editor, "서윤").filter((_, index) => picks[index] ?? true);
        const expected = picked
          .toReversed()
          .reduce(
            (whole, { from, to }) => whole.slice(0, from) + replacement + whole.slice(to),
            flat(editor),
          );

        const tr = new Transform(doc);
        replacePlaces(tr, picked, replacement);
        replaceInEditor(editor, picked, replacement);

        expect(tr.doc.eq(editor.state.doc)).toBe(true);
        expect(flat(editor)).toBe(expected);
        expect(() => normalize(validateShape(tr.doc.toJSON()))).not.toThrow();
        editor.commands.undo();
        expect(editor.state.doc.eq(doc)).toBe(true);
      },
    ),
  );
});

/** 글자마다 문서의 자리에 놓은 글. 블록의 경계는 `|` 다. */
function flat({ state }: Editor): string {
  let whole = "";
  state.doc.descendants((block, position) => {
    whole = whole.padEnd(position + 1, "|") + block.textContent;
    return false;
  });
  return whole.padEnd(state.doc.content.size, "|");
}

describe("자리의 이름과 앞뒤의 글", () => {
  it("다른 데를 고쳐 자리가 밀려도 이름이 같고, 앞뒤가 같은 자리는 차례로 가린다", () => {
    const editor = open(
      paragraph(text("서윤아")),
      paragraph(text("서윤아")),
      paragraph(text("서윤이")),
    );
    const before = keysOf(placesOf(editor, "서윤"));
    expect(new Set(before).size).toBe(3);
    editor.commands.insertContentAt(0, { type: "paragraph", content: [text("새 문단")] });
    expect(keysOf(placesOf(editor, "서윤"))).toEqual(before);
  });

  it("줄바꿈은 빈칸으로, 풀어 쓴 한글은 모아서 보인다", () => {
    const editor = open(
      paragraph(text("앞".normalize("NFD")), { type: "hard_break" }, text("서윤은 뒤")),
    );
    const [place] = placesOf(editor, "서윤");
    expect(place && contextOf(place)).toEqual({ before: "앞 ", match: "서윤", after: "은 뒤" });
  });
});
