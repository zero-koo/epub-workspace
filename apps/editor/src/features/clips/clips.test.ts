// @vitest-environment jsdom
import type { ChapterDoc } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import { AllSelection, NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { open, saved, select, type } from "../formatting/testEditor.js";
import { matching, readClip, type StoredClip } from "./clip.js";
import { type ClipDraft, draftOf } from "./draft.js";
import { insertCharacter, insertClip } from "./insert.js";

const text = (value: string, ...marks: object[]) => ({
  ...{ type: "text", text: value },
  ...(marks.length > 0 && { marks }),
});
const bold = { type: "bold" };
const p = (...content: object[]) => ({ type: "paragraph", ...(content.length > 0 && { content }) });
const centered = (value: string) => ({ ...p(text(value)), attrs: { align: "center" } });
const heading = (value: string) => ({
  ...{ type: "heading", attrs: { level: 2 }, content: [text(value)] },
});
const rule = { type: "horizontal_rule" };
const note = (id: string) => ({ type: "footnote", attrs: { id } });
const block = (id: string, ...content: object[]) => ({
  ...{ type: "footnote_block", attrs: { id }, content },
});
const image = (caption?: string) => ({
  ...{ type: "image", attrs: { src: "asset", alt: "" } },
  ...(caption !== undefined && { content: [text(caption)] }),
});
const list = (...items: object[]) => ({
  type: "bullet_list",
  content: items.map((item) => ({ type: "list_item", content: [item].flat() })),
});
const quote = (...content: object[]) => ({ type: "blockquote", content });

const docOf = (...content: object[]) => ({ type: "doc", content }) as unknown as ChapterDoc;
const draft = (editor: Editor): ClipDraft => draftOf(editor.state)!;
const contentOf = ({ doc }: ClipDraft) => JSON.parse(doc).content;
const selectAll = ({ state, view }: Editor) =>
  view.dispatch(state.tr.setSelection(new AllSelection(state.doc)));
/** `from` 의 글부터 `to` 의 글까지 고른다. */
function selectBetween(editor: Editor, from: string, to: string): void {
  select(editor, to);
  const { to: end } = editor.state.selection;
  select(editor, from);
  editor.commands.setTextSelection({ from: editor.state.selection.from, to: end });
}
/** `value` 의 바로 뒤에 커서를 둔다. */
function cursorAfter(editor: Editor, value: string): void {
  select(editor, value);
  editor.commands.setTextSelection(editor.state.selection.to);
}

describe("고른 글로 만들기", () => {
  it("문단의 일부면 서식만 담고 문단의 종류와 정렬은 담지 않는다", () => {
    const editor = open({
      ...{ type: "heading", attrs: { level: 1, align: "center" } },
      content: [text("앞 "), text("굵은", bold), text(" 뒤")],
    });
    select(editor, "굵은 뒤".slice(0, 3));
    expect(contentOf(draft(editor))).toEqual([p(text("굵은", bold), text(" "))]);
  });

  it("문단을 통째로 고르면 종류와 정렬까지 담는다", () => {
    const editor = open(centered("＊ ＊ ＊"), heading("판권"), rule, p(text("끝")));
    select(editor, "＊ ＊ ＊");
    expect(contentOf(draft(editor))).toEqual([centered("＊ ＊ ＊")]);
    selectBetween(editor, "＊", "끝");
    expect(contentOf(draft(editor))).toEqual([
      centered("＊ ＊ ＊"),
      heading("판권"),
      rule,
      p(text("끝")),
    ]);
  });

  it("안쪽 목록부터 골라도 저장할 수 있는 모양이다", () => {
    const editor = open(list([p(text("밖")), list(p(text("안")))], p(text("다음"))));
    selectBetween(editor, "안", "다음");
    expect(contentOf(draft(editor))).toEqual([list([p(), list(p(text("안")))], p(text("다음")))]);
  });

  it("목록의 항목을 통째로 고르면 그 항목만 든 목록이다", () => {
    const editor = open(list(p(text("하나")), p(text("둘"))));
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 1)));
    expect(contentOf(draft(editor))).toEqual([list(p(text("하나")))]);
  });

  it("장면 전환만 골라도 담는다", () => {
    const editor = open(rule, p(text("글")));
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
    expect(contentOf(draft(editor))).toEqual([rule]);
  });

  it("이미지를 빼고 세며, 캡션은 문단으로 남긴다", () => {
    const editor = open(p(text("앞")), image("바다"), quote(image()), image(), p(text("뒤")));
    selectAll(editor);
    expect(draft(editor).images).toBe(3);
    expect(contentOf(draft(editor))).toEqual([p(text("앞")), p(text("바다")), p(text("뒤"))]);
  });

  it("캡션만 고르면 이미지를 고른 것이 아니다", () => {
    const editor = open(image("바다"), p());
    select(editor, "바다");
    expect(draft(editor)).toMatchObject({ images: 0 });
    expect(contentOf(draft(editor))).toEqual([p(text("바다"))]);
  });

  it("담을 글이 없으면 만들지 않는다", () => {
    const editor = open(image(), p(), p());
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
    expect(draftOf(editor.state)).toBeNull();
    selectAll(editor);
    expect(draftOf(editor.state)).toBeNull();
  });

  it("각주는 글까지 담고, 가리키지 않는 각주는 담지 않는다", () => {
    const editor = open(
      p(text("하나"), text("1", note("a")), text(" 둘"), text("2", note("b"))),
      block("a", p(text("첫 각주"))),
      block("b", p(text("둘째 각주"))),
    );
    selectBetween(editor, " 둘", "2");
    expect(draft(editor).footnotes).toBe(1);
    expect(contentOf(draft(editor))).toEqual([
      p(text(" 둘"), text("2", note("b"))),
      block("b", p(text("둘째 각주"))),
    ]);
  });

  it("각주의 글만 고르면 보통 글로 담는다", () => {
    const editor = open(
      p(text("하나"), text("1", note("a"))),
      block("a", p(text("첫 줄")), p(text("둘째 줄"))),
    );
    selectBetween(editor, "첫 줄", "둘째 줄");
    expect(draft(editor).footnotes).toBe(0);
    expect(contentOf(draft(editor))).toEqual([p(text("첫 줄")), p(text("둘째 줄"))]);
  });
});

describe("상용구 넣기", () => {
  const undone = (editor: Editor) => {
    editor.commands.undo();
    return saved(editor);
  };

  it("문단 하나는 쓰던 문장 가운데에 서식까지 들어간다", () => {
    const editor = open(p(text("앞뒤")));
    const before = saved(editor);
    cursorAfter(editor, "앞");
    insertClip(editor, docOf(p(text("굵게", bold))));
    expect(saved(editor)).toEqual([p(text("앞"), text("굵게", bold), text("뒤"))]);
    expect(undone(editor)).toEqual(before);
  });

  it("여러 문단은 커서에서 나뉘어 들어간다", () => {
    const editor = open(p(text("앞뒤")));
    const before = saved(editor);
    cursorAfter(editor, "앞");
    insertClip(editor, docOf(p(text("하나")), centered("둘"), p(text("셋"))));
    expect(saved(editor)).toEqual([p(text("앞하나")), centered("둘"), p(text("셋뒤"))]);
    expect(undone(editor)).toEqual(before);
  });

  it("빈 줄은 상용구로 바뀌고 커서는 그 끝에 있다", () => {
    const editor = open(p(text("앞")), p(), p(text("뒤")));
    const before = saved(editor);
    editor.commands.setTextSelection(4);
    insertClip(editor, docOf(centered("＊ ＊ ＊")));
    type(editor, "!");
    expect(saved(editor)).toEqual([p(text("앞")), centered("＊ ＊ ＊!"), p(text("뒤"))]);
    expect(undone(editor)).toEqual([p(text("앞")), centered("＊ ＊ ＊"), p(text("뒤"))]);
    expect(undone(editor)).toEqual(before);
  });

  it("바로 앞에 친 글은 되돌리기에 함께 빠지지 않는다", () => {
    const editor = open(p());
    type(editor, "친 글");
    insertClip(editor, docOf(p(text("상용구"))));
    expect(undone(editor)).toEqual([p(text("친 글"))]);
  });

  it("제목으로 시작할 수 없는 목록의 빈 항목에는 글만 이어지고 빈 줄이 남지 않는다", () => {
    const editor = open(list(p(text("항목")), p()), p(text("끝")));
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize - 3);
    insertClip(editor, docOf(heading("제목"), p(text("글"))));
    type(editor, "!");
    expect(saved(editor)).toEqual([
      list(p(text("항목")), [p(text("제목")), p(text("글!"))]),
      p(text("끝")),
    ]);
  });

  it("장면 전환으로 끝나면 이어 쓸 줄을 남긴다", () => {
    const editor = open(p());
    insertClip(editor, docOf(p(text("끝")), rule));
    type(editor, "다음");
    expect(saved(editor)).toEqual([p(text("끝")), rule, p(text("다음"))]);
  });

  it("고른 글은 상용구로 바뀐다", () => {
    const editor = open(p(text("가나다")));
    const before = saved(editor);
    select(editor, "나");
    insertClip(editor, docOf(p(text("라"))));
    expect(saved(editor)).toEqual([p(text("가라다"))]);
    expect(undone(editor)).toEqual(before);
  });

  it.each([
    ["목록", list(p(text("항목"))), "항목"],
    ["목록의 빈 항목", list(p(text("항목")), p()), null],
    ["인용", quote(p(text("항목"))), "항목"],
    ["인용의 빈 줄", quote(p(text("항목")), p()), null],
  ])("%s 안에 넣어도 저장할 수 있고 글이 모두 남는다", (_, holder, after) => {
    const editor = open(holder, p(text("끝")));
    const before = saved(editor);
    let end = 0;
    editor.state.doc.descendants((node, position) => {
      if (after === null && node.type.name === "paragraph" && node.content.size === 0) {
        end = position + 1;
      }
    });
    if (after === null) {
      editor.commands.setTextSelection(end);
    } else {
      cursorAfter(editor, after);
    }
    insertClip(editor, docOf(heading("제목"), list(p(text("안"))), rule, p(text("글"))));
    saved(editor);
    for (const word of ["항목", "제목", "안", "글", "끝"]) {
      expect(editor.state.doc.textContent).toContain(word);
    }
    expect(undone(editor)).toEqual(before);
  });

  it("각주는 챕터 끝에 놓이고 번호가 이어지며, 넣을 때마다 새 각주다", () => {
    const editor = open(
      p(text("처음"), text("1", note("b"))),
      p(text("끝")),
      block("b", p(text("원래 각주"))),
    );
    const before = saved(editor);
    const clip = docOf(p(text("판권"), text("1", note("a"))), block("a", p(text("상용구 각주"))));
    cursorAfter(editor, "끝");
    insertClip(editor, clip);
    expect(undone(editor)).toEqual(before);
    editor.commands.redo();
    insertClip(editor, clip);

    const [, last, ...blocks] = saved(editor) as {
      content: { text: string; marks?: { attrs: { id: string } }[] }[];
      attrs: { id: string };
    }[];
    expect(last!.content.map(({ text: value }) => value)).toEqual(["끝판권", "2", "판권", "3"]);
    const ids = blocks.map(({ attrs }) => attrs.id);
    expect(new Set(ids).size).toBe(3);
    expect(last!.content.flatMap(({ marks = [] }) => marks.map(({ attrs }) => attrs.id))).toEqual(
      ids.slice(1),
    );
  });

  it("만든 것을 그대로 넣으면 같은 글이다", () => {
    const source = open(heading("판권"), list(p(text("지은이", bold))), centered("끝"));
    selectAll(source);
    const target = open(p());
    insertClip(target, JSON.parse(draft(source).doc));
    expect(saved(target)).toEqual(saved(source));
  });
});

describe("특수문자 넣기", () => {
  it("이어서 넣으면 누른 차례대로 둘레의 서식을 따른다", () => {
    const editor = open(p(text("앞뒤", bold)));
    cursorAfter(editor, "앞");
    for (const character of "「」…") {
      insertCharacter(editor, character, null);
    }
    expect(saved(editor)).toEqual([p(text("앞「」…뒤", bold))]);
  });
});

describe("저장된 상용구 읽기", () => {
  const stored = (name: string, doc: object, docSchemaVersion = 2) =>
    readClip({ name, doc: JSON.stringify(doc), docSchemaVersion } as StoredClip);

  it("각주를 빼고 한 줄로 잇는다", () => {
    const doc = docOf(
      heading("판권"),
      p(text("글"), text("1", note("a"))),
      rule,
      block("a", p(text("각주"))),
    );
    expect(stored("판권", doc).body).toMatchObject({ kind: "ready", text: "판권 글 ***" });
  });

  it("옛 버전의 글은 옮겨 읽고, 새 버전과 깨진 글은 그것만 못 쓴다", () => {
    const doc = docOf(p(text("글")));
    expect(stored("옛", doc, 1).body.kind).toBe("ready");
    expect(stored("새", doc, 999).body.kind).toBe("newer");
    expect(stored("깨짐", docOf({ type: "모름" })).body.kind).toBe("broken");
  });

  it("이름과 글에서 정규형을 가리지 않고 찾는다", () => {
    const clips = [
      stored("작가의 말", docOf(p(text("안녕하세요")))),
      stored("판권", docOf(p(text("지은이")))),
      stored("새 버전", {}, 999),
    ];
    const names = (query: string) => matching(clips, query).map((clip) => clip.stored.name);
    expect(names(" 작가".normalize("NFD"))).toEqual(["작가의 말"]);
    expect(names("지은")).toEqual(["판권"]);
    expect(names(" ")).toHaveLength(3);
  });
});
