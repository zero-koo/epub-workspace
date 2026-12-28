// @vitest-environment jsdom
import { type ChapterDoc, validateShape } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import type { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { assert, nat, property } from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notify } from "../../ui/notices.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { captionedImage, enterCaption } from "./imageKeys.js";
import { imagePlace, imageType, insertImage, selectedImage, setAlt } from "./placement.js";
import { assetOf, createTestServer, png } from "./testServer.js";

vi.mock(import("../../ui/notices.js"), () => ({ notify: vi.fn() }));

const images = createImageUrls(() => Promise.resolve([]));
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const image = (src: string, alt = "") => ({ type: "image", attrs: { src, alt } });
const docOf = (...content: object[]) => ({ type: "doc", content }) as unknown as ChapterDoc;

let editors: Editor[] = [];
function open(doc: ChapterDoc) {
  const editor = createManuscriptEditor(doc, images);
  editors.push(editor);
  const fake = createTestServer();
  const { imageEditing } = editor.storage;
  imageEditing.connect(fake.server);
  if (imageEditing.places === null) {
    throw new Error("자리를 만들지 않았다");
  }
  return { ...fake, editor, places: imageEditing.places, uploads: imageEditing.uploads };
}
afterEach(() => {
  for (const editor of editors) {
    editor.destroy();
  }
  editors = [];
  vi.mocked(notify).mockClear();
});

/** 노드마다 이미지의 `src` 나 글자. */
const outline = (editor: Editor) =>
  editor.state.doc.children.map((node) => node.attrs.src ?? node.textContent);
const hostsIn = (editor: Editor) => editor.view.dom.querySelectorAll(".image-upload").length;

/** 등록을 붙잡아 둔다. */
function holdRegister(fake: ReturnType<typeof open>) {
  const { register } = fake.server;
  const gate = Promise.withResolvers<void>();
  fake.server.register = async (fileIds) => {
    await gate.promise;
    return await register(fileIds);
  };
  return gate.resolve;
}

describe("원고에 올리는 이미지", () => {
  it("등록이 끝날 때까지 문서에 없고, 앞의 글을 고쳐도 제자리에 들어간다", async () => {
    const fake = open(docOf(paragraph("하나"), paragraph("둘")));
    const { editor, places } = fake;
    const release = holdRegister(fake);
    places.start([png("가.png")], 3);
    expect(hostsIn(editor)).toBe(1);
    editor.commands.insertContentAt(0, [paragraph("앞에"), paragraph("더한 글")]);
    editor.commands.insertContentAt(1, "맨 ");
    expect(outline(editor)).toEqual(["맨 앞에", "더한 글", "하나", "둘"]);
    release();
    await vi.waitFor(() =>
      expect(outline(editor)).toEqual(["맨 앞에", "더한 글", "하나", assetOf("가.png"), "둘"]),
    );
    expect(hostsIn(editor)).toBe(0);
    expect(fake.uploads.current()).toEqual([]);
  });

  it("앞뒤의 글을 모두 지워도 자리가 남는다", async () => {
    const fake = open(docOf(paragraph("하나"), paragraph("둘")));
    const release = holdRegister(fake);
    fake.places.start([png("가.png")], 3);
    fake.editor.commands.clearContent();
    release();
    await vi.waitFor(() => expect(outline(fake.editor)).toContain(assetOf("가.png")));
  });

  it("여러 장은 고른 순서로 들어가고, 늦게 성공한 것도 제 순서에 들어간다", async () => {
    const { editor, places, uploads, errors } = open(docOf(paragraph("하나"), paragraph("둘")));
    errors.set("나.png", "svg-sanitize-failed");
    places.start([png("가.png"), png("나.png"), png("다.png")], 3);
    const [a, b, c] = ["가.png", "나.png", "다.png"].map(assetOf);
    await vi.waitFor(() => expect(outline(editor)).toEqual(["하나", a, c, "둘"]));
    expect(hostsIn(editor)).toBe(1);
    errors.clear();
    uploads.retry(uploads.current().map(({ id }) => id));
    await vi.waitFor(() => expect(outline(editor)).toEqual(["하나", a, b, c, "둘"]));
  });

  it("뺀 것은 자리도 없어진다", async () => {
    const { editor, places, uploads } = open(docOf(paragraph("하나")));
    places.start([png("글.pdf", "application/pdf")], 1);
    const [failed] = uploads.current();
    places.remove(failed?.id ?? "");
    await vi.waitFor(() => expect(hostsIn(editor)).toBe(0));
    expect(uploads.current()).toEqual([]);
  });

  it("읽기만 하는 동안에는 넣지 않고, 고칠 수 있게 되면 넣는다", async () => {
    const { editor, places, uploads } = open(docOf(paragraph("하나")));
    editor.setEditable(false, false);
    places.start([png("가.png")], 1);
    await vi.waitFor(() => expect(uploads.current()[0]?.state.kind).toBe("registered"));
    await Promise.resolve();
    expect(outline(editor)).toEqual(["하나"]);
    editor.setEditable(true, false);
    await vi.waitFor(() => expect(outline(editor)).toEqual([assetOf("가.png"), "하나"]));
  });

  it("넣은 것은 앞의 글과 따로 되돌린다", async () => {
    const { editor, places } = open(docOf(paragraph("하나")));
    editor.commands.insertContentAt(3, "!");
    places.start([png("가.png")], 3);
    await vi.waitFor(() => expect(outline(editor)).toEqual(["하나!", assetOf("가.png")]));
    editor.commands.undo();
    expect(outline(editor)).toEqual(["하나!"]);
    editor.commands.redo();
    expect(outline(editor)).toEqual(["하나!", assetOf("가.png")]);
  });

  it("끝나기 전에 편집기를 닫아도 등록까지 하고, 남은 것과 뺀 것을 알린다", async () => {
    const { editor, places, uploads, calls, errors } = open(docOf(paragraph("하나")));
    errors.set("나.png", "svg-sanitize-failed");
    places.start([png("가.png"), png("나.png")], 1);
    editor.destroy();
    await vi.waitFor(() => expect(uploads.current()).toEqual([]));
    expect(calls.registered).toEqual([["가.png", "나.png"]]);
    expect(vi.mocked(notify).mock.calls).toEqual([
      ["원고에 넣지 못한 이미지 1장이 이 책의 「이미지」에 있습니다."],
      ["올리지 못한 이미지 1장은 원고에서 뺐습니다."],
    ]);
  });

  it("글자를 조합하는 동안에는 넣지 않고, 끝나면 넣는다", async () => {
    const { editor, places, uploads } = open(docOf(paragraph("하나")));
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    places.start([png("가.png")], 3);
    await vi.waitFor(() => expect(uploads.current()[0]?.state.kind).toBe("registered"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(outline(editor)).toEqual(["하나"]);
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await vi.waitFor(() => expect(outline(editor)).toEqual(["하나", assetOf("가.png")]));
  });

  it("Word 처럼 글과 그 그림을 함께 주면 글을 붙인다", () => {
    const { editor, uploads } = open(docOf(paragraph("하나")));
    const paste = (html: string) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      const clipboardData = {
        files: [png("찍은 것.png")],
        types: ["text/html", "Files"],
        getData: (type: string) => (type === "text/html" ? html : ""),
      };
      editor.view.dom.dispatchEvent(Object.assign(event, { clipboardData }));
    };
    paste("<p>붙인 글</p>");
    expect(uploads.current()).toEqual([]);
    expect(editor.getText()).toContain("붙인 글");
    paste('<img src="https://example.com/a.png">');
    expect(uploads.current()).toHaveLength(1);
  });
});

describe("이미지가 들어갈 자리", () => {
  it("어떤 글의 어느 자리에서도 챕터 문서가 되고 글을 나누지 않는다", async () => {
    await assert(
      property(chapterDocs(), nat(), (doc, seed) => {
        const editor = createManuscriptEditor(doc, images);
        try {
          const { state } = editor;
          const type = imageType(state);
          const place = imagePlace(state.doc, seed % (state.doc.content.size + 1), type);
          expect(state.doc.resolve(place).parent.inlineContent).toBe(false);
          const next = state.tr.insert(place, type.create({ src: "새것", alt: "" })).doc;
          next.check();
          expect(() => validateShape(next.toJSON())).not.toThrow();
        } finally {
          editor.destroy();
        }
      }),
    );
  });

  it("빈 문단과 문단의 처음이면 앞에, 아니면 뒤에 넣고 커서는 그대로 둔다", () => {
    const { editor } = open(docOf(paragraph("하나"), { type: "paragraph" }, paragraph("둘")));
    editor.commands.setTextSelection(5);
    insertImage(editor, "빈 문단");
    editor.commands.setTextSelection(2);
    insertImage(editor, "글 가운데");
    expect(outline(editor)).toEqual(["하나", "글 가운데", "빈 문단", "", "둘"]);
    expect(editor.state.selection.from).toBe(2);
  });
});

describe("고른 이미지", () => {
  const press = (editor: Editor, key: string) =>
    editor.view.someProp("handleKeyDown", (handle) =>
      handle(editor.view, new KeyboardEvent("keydown", { key })),
    ) === true;

  it("대체 텍스트를 고쳐도 고른 채로 있다", () => {
    const { editor } = open(docOf(image("가"), paragraph("하나")));
    editor.commands.setNodeSelection(0);
    setAlt(editor, "달밤");
    expect(selectedImage(editor.state)?.attrs.alt).toBe("달밤");
  });

  it("이미지에서 화살표를 누르면 이웃한 이미지를 고르고, 캡션에는 바로 들어가지 않는다", () => {
    const { editor } = open(docOf(image("가"), image("나"), paragraph("하나")));
    editor.commands.setNodeSelection(0);
    expect(press(editor, "ArrowDown")).toBe(true);
    expect(selectedImage(editor.state)?.attrs.src).toBe("나");
    expect(press(editor, "ArrowUp")).toBe(true);
    expect(selectedImage(editor.state)?.attrs.src).toBe("가");
  });

  it("캡션에서 Esc 는 이미지로, Enter 는 아래의 새 문단으로 간다", () => {
    const { editor } = open(docOf(image("가"), paragraph("하나")));
    editor.commands.setNodeSelection(0);
    enterCaption(editor);
    expect(captionedImage(editor.state)?.from).toBe(0);
    editor.commands.insertContent("달");
    expect(press(editor, "Escape")).toBe(true);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    enterCaption(editor);
    expect(press(editor, "Enter")).toBe(true);
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(outline(editor)).toEqual(["가", "", "하나"]);
    expect(editor.state.doc.firstChild?.textContent).toBe("달");
  });

  it("캡션 처음의 Backspace 는 글을 합치지 않고 이미지를 고른다", () => {
    const { editor } = open(docOf(paragraph("하나"), image("가"), paragraph("둘")));
    editor.commands.setTextSelection(5);
    expect(captionedImage(editor.state)?.from).toBe(4);
    expect(press(editor, "Delete")).toBe(true);
    expect(press(editor, "Backspace")).toBe(true);
    expect(selectedImage(editor.state)?.attrs.src).toBe("가");
    expect(outline(editor)).toEqual(["하나", "가", "둘"]);
  });
});
