// @vitest-environment jsdom
import { chapterDocs } from "@epub/chapter/testing";
import { TextSelection } from "@tiptap/pm/state";
import { assert, integer, property } from "fast-check";
import { describe, expect, it } from "vitest";
import { replaceDoc } from "../writing/manuscriptEditor.js";
import { footnoteAction, insertFootnote } from "./footnotes.js";
import { open, paste, press, saved, select, type } from "./testEditor.js";

const text = (value: string) => ({ type: "text", text: value }) as const;
const reference = (value: string, id: string) =>
  ({ type: "text", text: value, marks: [{ type: "footnote", attrs: { id } }] }) as const;
const paragraph = (...content: (ReturnType<typeof text> | ReturnType<typeof reference>)[]) =>
  ({ type: "paragraph", content }) as const;
const block = (id: string, value: string) =>
  ({ type: "footnote_block", attrs: { id }, content: [paragraph(text(value))] }) as const;

type Editor = ReturnType<typeof open>;

/** 본문은 `글[1]`, 각주는 `1: 글` 로 적는다. 참조와 블록의 id 가 어긋나면 번호가 비어 드러난다. */
function look({ state }: Editor): string[] {
  const labels = new Map<string, string>();
  const lines: string[] = [];
  for (const node of state.doc.children) {
    if (node.type.name === "footnote_block") {
      lines.push(`${labels.get(node.attrs.id) ?? ""}: ${node.textContent}`);
      continue;
    }
    let line = "";
    node.descendants((child) => {
      const mark = child.marks.find((one) => one.type.name === "footnote");
      if (mark !== undefined) {
        labels.set(mark.attrs.id, child.text ?? "");
      }
      line += mark === undefined ? (child.text ?? "") : `[${child.text}]`;
    });
    lines.push(line);
  }
  return lines;
}

const twoNotes = () =>
  open(
    paragraph(text("가"), reference("1", "a"), text("나"), reference("2", "b"), text("다")),
    block("a", "첫째"),
    block("b", "둘째"),
  );

/** 고른 것을 잘라 내거나 복사한 HTML. */
const copied = ({ view }: Editor) =>
  view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;

describe("각주", () => {
  it("고른 글 뒤에 참조를 넣고 챕터 끝의 새 블록으로 커서를 옮긴다", () => {
    const editor = open(paragraph(text("무림의 고수")), paragraph(text("다음 문단")));
    select(editor, "무림");
    insertFootnote(editor);
    type(editor, "강호");
    expect(look(editor)).toEqual(["무림[1]의 고수", "다음 문단", "1: 강호"]);
    expect(() => saved(editor)).not.toThrow();
  });

  it("사이에 넣으면 블록도 사이에 들어가고 뒤의 번호가 밀린다", () => {
    const editor = twoNotes();
    select(editor, "나");
    insertFootnote(editor);
    type(editor, "사이");
    expect(look(editor)).toEqual(["가[1]나[2][3]다", "1: 첫째", "2: 사이", "3: 둘째"]);
    editor.commands.setTextSelection(1);
    insertFootnote(editor);
    type(editor, "맨 앞");
    expect(look(editor)[0]).toBe("[1]가[2]나[3][4]다");
    expect(look(editor)[1]).toBe("1: 맨 앞");
  });

  it("블록의 순서가 참조와 다른 책에서도 새 각주에 이어 쓴다", () => {
    const editor = open(
      paragraph(text("가"), reference("1", "a"), text("나"), reference("2", "b"), text("다")),
      block("b", "둘째"),
      block("a", "첫째"),
    );
    select(editor, "나");
    insertFootnote(editor);
    type(editor, "사이");
    expect(look(editor)).toEqual(["가[1]나[2][3]다", "1: 첫째", "2: 사이", "3: 둘째"]);
  });

  it("본문에서 각주까지 골라도 새 참조는 본문에 넣는다", () => {
    const editor = twoNotes();
    editor.commands.selectAll();
    insertFootnote(editor);
    type(editor, "셋째");
    expect(look(editor)).toEqual(["가[1]나[2]다[3]", "1: 첫째", "2: 둘째", "3: 셋째"]);
  });

  it("참조를 지우면 블록도 없어지고, 되돌리면 함께 돌아오고, 다시 하면 함께 없어진다", () => {
    const editor = twoNotes();
    const before = saved(editor);
    editor.commands.setTextSelection(3);
    press(editor, "Backspace");
    expect(look(editor)).toEqual(["가나[1]다", "1: 둘째"]);
    editor.commands.undo();
    expect(saved(editor)).toEqual(before);
    editor.commands.redo();
    expect(look(editor)).toEqual(["가나[1]다", "1: 둘째"]);
  });

  it("넣은 것을 되돌리면 참조와 블록이 함께 없어진다", () => {
    const editor = open(paragraph(text("무림")));
    const before = saved(editor);
    select(editor, "무림");
    insertFootnote(editor);
    editor.commands.undo();
    expect(saved(editor)).toEqual(before);
  });

  it("두 자리 번호도 한 번에 지운다", () => {
    const editor = open(paragraph(text("가"), reference("12", "a"), text("나")), block("a", "글"));
    editor.commands.setTextSelection(2);
    press(editor, "Delete");
    expect(look(editor)).toEqual(["가나"]);
  });

  it("원본의 낱말에 붙은 참조는 통째로 지우지 않는다", () => {
    const editor = open(paragraph(reference("천하제일", "a")), block("a", "글"));
    const before = saved(editor);
    editor.commands.setTextSelection(5);
    press(editor, "Backspace");
    expect(saved(editor)).toEqual(before);
  });

  it("블록을 지우면 번호도 지우고, 원본의 글에 붙은 참조는 글을 남긴다", () => {
    const editor = open(
      paragraph(text("가"), reference("1", "a"), reference("낱말", "b")),
      block("a", "첫째"),
      block("b", "둘째"),
    );
    const { doc, tr } = editor.state;
    editor.view.dispatch(tr.delete(doc.firstChild?.nodeSize ?? 0, doc.content.size));
    expect(saved(editor)).toEqual([paragraph(text("가낱말"))]);
  });

  it("가져온 책의 참조 없는 블록은 두고, 이어지지 않는 번호는 고치지 않는다", () => {
    const editor = open(
      paragraph(text("가"), reference("7", "a"), text("나"), reference("3", "b"), text("다")),
      block("a", "첫째"),
      block("x", "홀로"),
      block("b", "둘째"),
    );
    select(editor, "다");
    insertFootnote(editor);
    expect(look(editor)).toEqual(["가[7]나[3]다[4]", "7: 첫째", ": 홀로", "3: 둘째", "4: "]);
  });

  it("책 전체에 매긴 번호는 처음 수에서 이어 간다", () => {
    const editor = open(
      paragraph(text("가"), reference("15", "a"), text("나"), reference("16", "b"), text("다")),
      block("a", "첫째"),
      block("b", "둘째"),
    );
    editor.commands.setTextSelection(4);
    press(editor, "Backspace");
    expect(look(editor)).toEqual(["가나[15]다", "15: 둘째"]);
  });

  it("잘라 내어 뒤에 붙이면 각주의 글이 따라가고 순서와 번호가 바뀐다", () => {
    const editor = twoNotes();
    editor.commands.setTextSelection({ from: 1, to: 3 });
    const html = copied(editor);
    editor.commands.deleteSelection();
    expect(look(editor)).toEqual(["나[1]다", "1: 둘째"]);
    editor.commands.setTextSelection(4);
    paste(editor, html);
    expect(look(editor)).toEqual(["나[1]다가[2]", "1: 둘째", "2: 첫째"]);
    expect(() => saved(editor)).not.toThrow();
  });

  it("다른 챕터에 붙이면 블록이 함께 가고, id 가 같은 다른 각주와 섞이지 않는다", () => {
    const from = open(paragraph(text("옮길"), reference("1", "a")), block("a", "옮긴 각주"));
    from.commands.setTextSelection({ from: 1, to: 4 });
    const html = copied(from);
    const editor = open(paragraph(text("원래"), reference("1", "a")), block("a", "원래 각주"));
    editor.commands.setTextSelection(1);
    paste(editor, html);
    expect(look(editor)).toEqual(["옮길[1]원래[2]", "1: 옮긴 각주", "2: 원래 각주"]);
    expect(() => saved(editor)).not.toThrow();
  });

  it("같은 챕터에 복사해 붙이면 같은 각주를 함께 가리킨다", () => {
    const editor = open(paragraph(text("가"), reference("1", "a")), block("a", "글"));
    editor.commands.setTextSelection({ from: 1, to: 3 });
    const html = copied(editor);
    editor.commands.setTextSelection(3);
    paste(editor, html);
    expect(look(editor)).toEqual(["가[1]가[1]", "1: 글"]);
  });

  it("참조만 복사해 바로 뒤에 붙여도 번호가 11 이 되지 않는다", () => {
    const editor = twoNotes();
    editor.commands.setTextSelection({ from: 2, to: 3 });
    const html = copied(editor);
    editor.commands.setTextSelection(3);
    paste(editor, html);
    expect(look(editor)).toEqual(["가[1]나[2]다", "1: 첫째", "2: 둘째"]);
  });

  it("각주와 이미지를 함께 붙여도 뒤의 본문이 캡션에 들어가지 않는다", () => {
    const image = { type: "image", attrs: { src: "asset", alt: "" }, content: [text("설명")] };
    const from = open(paragraph(text("가"), reference("1", "a")), image, block("a", "글"));
    from.commands.setTextSelection({ from: 1, to: 3 });
    const { doc, tr } = from.state;
    from.view.dispatch(
      tr.setSelection(TextSelection.create(doc, 1, doc.child(0).nodeSize + 1 + 2)),
    );
    const html = copied(from);
    const editor = open(paragraph(text("앞뒤")));
    editor.commands.setTextSelection(2);
    paste(editor, html);
    expect(look(editor)).toEqual(["앞가[1]", "설명", "뒤", "1: 글"]);
  });

  it("블록까지 모두 골라 복사한 것을 문단 가운데에 붙여도 각주가 끝에 있다", () => {
    const from = twoNotes();
    from.commands.selectAll();
    const html = copied(from);
    const editor = open(paragraph(text("앞뒤")));
    editor.commands.setTextSelection(2);
    paste(editor, html);
    expect(look(editor)).toEqual(["앞", "가[1]나[2]다뒤", "1: 첫째", "2: 둘째"]);
  });

  it("블록 없이 온 참조와 쓸 수 없는 id 는 남기지 않는다", () => {
    const editor = open(paragraph(text("앞")));
    paste(
      editor,
      '<p>글<sup data-footnote="a">1</sup><sup data-footnote="b">말</sup></p><aside data-footnote-block="1 2"><p>각주</p></aside>',
    );
    expect(() => saved(editor)).not.toThrow();
    expect(editor.state.doc.textContent).toContain("글말");
  });

  it("각주 안의 빈 문단에서 Enter 를 쳐도 각주가 갈라지지 않는다", () => {
    const editor = open(paragraph(text("가"), reference("1", "a")), {
      type: "footnote_block",
      attrs: { id: "a" },
      content: [paragraph(text("앞")), { type: "paragraph" }, paragraph(text("뒤"))],
    });
    editor.commands.setTextSelection(4 + 1 + 3 + 1);
    press(editor, "Enter");
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.doc.child(1).childCount).toBe(4);
  });

  it("서버에서 온 글은 고치지 않는다", () => {
    const editor = twoNotes();
    const next = [paragraph(text("가나다")), block("a", "첫째"), block("b", "둘째")] as const;
    replaceDoc(editor, { type: "doc", content: [...next] });
    expect(saved(editor)).toEqual(next);
  });

  it("참조를 골랐으면 블록으로, 블록 안이면 참조로 간다", () => {
    const editor = twoNotes();
    editor.commands.setTextSelection({ from: 2, to: 3 });
    expect(footnoteAction(editor.state)).toEqual({ kind: "toBlock", id: "a" });
    select(editor, "둘째");
    expect(footnoteAction(editor.state)).toEqual({ kind: "toReference", id: "b" });
    select(editor, "다");
    expect(footnoteAction(editor.state)).toEqual({ kind: "insert" });
  });

  it("어떤 글의 어디를 지우고 붙이고 되돌려도 저장할 수 있다", async () => {
    const place = integer({ min: 0, max: 1_000_000 });
    /** 작가가 고를 수 있는 가장 가까운 자리. */
    const pick = (editor: Editor, one: number, other = one) => {
      const { doc, tr } = editor.state;
      const at = (value: number) => {
        const position = value % (doc.content.size + 1);
        const before = doc.resolve(position).nodeBefore?.text ?? "";
        return doc.resolve(before.isWellFormed() ? position : position - 1);
      };
      editor.view.dispatch(tr.setSelection(TextSelection.between(at(one), at(other))));
    };
    /** 각주마다의 글. 번호는 다시 매겨질 수 있어 뺀다. */
    const notesIn = ({ state }: Editor) =>
      new Map(
        state.doc.children
          .filter((node) => node.type.name === "footnote_block")
          .map((node) => [node.attrs.id, node.textContent.replaceAll(/\d/gu, "")]),
      );
    await assert(
      property(chapterDocs(), place, place, place, (doc, one, other, to) => {
        const editor = open(...doc.content);
        const check = () => expect(() => saved(editor)).not.toThrow();
        pick(editor, one, other);
        const html = copied(editor);
        editor.commands.deleteSelection();
        check();
        pick(editor, to);
        paste(editor, html);
        check();
        const notes = notesIn(editor);
        const count = editor.state.doc.childCount;
        if (footnoteAction(editor.state).kind === "insert") {
          insertFootnote(editor);
          check();
        }
        const isInserted = editor.state.doc.childCount > count;
        if (isInserted) {
          type(editor, "새");
        }
        // 이어 친 글은 새 각주에만 들어간다.
        const after = notesIn(editor);
        const added = [...after].filter(([id]) => !notes.has(id)).map(([, note]) => note);
        expect(added).toEqual(isInserted ? ["새"] : []);
        expect(after).toEqual(new Map([...after, ...notes]));
        editor.commands.undo();
        check();
        editor.destroy();
      }),
    );
  });
});
