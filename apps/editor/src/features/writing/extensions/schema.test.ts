// @vitest-environment jsdom
import { normalize, validateShape } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import { assert, property } from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { writeBody } from "../body.js";
import { createImageUrls } from "../imageUrls.js";
import { createManuscriptEditor, replaceDoc } from "../manuscriptEditor.js";

const images = createImageUrls(() => Promise.resolve([]));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const empty = { type: "doc", content: [{ type: "paragraph" }] } as const;

let editors: ReturnType<typeof createManuscriptEditor>[] = [];
const open = (doc: Parameters<typeof createManuscriptEditor>[0]) => {
  const editor = createManuscriptEditor(doc, images);
  editors.push(editor);
  return editor;
};
afterEach(() => {
  for (const editor of editors) {
    editor.destroy();
  }
  editors = [];
});

describe("원고 편집기의 스키마", () => {
  it("넣고 꺼낸 문서는 뜻이 같고 validateShape 를 통과한다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        const editor = createManuscriptEditor(doc, images);
        try {
          const taken = JSON.parse(writeBody(editor));
          expect(plain(normalize(validateShape(taken)))).toEqual(plain(normalize(doc)));
          expect(plain(normalize(validateShape(editor.getJSON())))).toEqual(plain(normalize(doc)));
        } finally {
          editor.destroy();
        }
      }),
    );
  });

  it("어떤 글을 어떤 글로 바꿔도 바꾼 글과 같다", async () => {
    await assert(
      property(chapterDocs(), chapterDocs(), (before, after) => {
        const editor = createManuscriptEditor(before, images);
        try {
          replaceDoc(editor, after);
          expect(JSON.parse(writeBody(editor))).toEqual(plain(normalize(after)));
        } finally {
          editor.destroy();
        }
      }),
    );
  });

  it("HTML 로 옮겼다가 다시 읽은 문서도 validateShape 를 통과한다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        const editor = createManuscriptEditor(doc, images);
        try {
          const html = editor.getHTML();
          editor.commands.setContent(html, { parseOptions: { preserveWhitespace: "full" } });
          expect(() => validateShape(editor.getJSON())).not.toThrow();
        } finally {
          editor.destroy();
        }
      }),
    );
  });

  it("스키마에 없는 본문은 빈 글로 열지 않고 던진다", () => {
    const unknown = { type: "doc", content: [{ type: "table" }] } as unknown as typeof empty;
    expect(() => open(unknown)).toThrow();
  });

  it("밖의 이미지와 쓸 수 없는 링크는 읽지 않고 글만 남긴다", () => {
    const editor = open(empty);
    editor.commands.setContent(
      '<p><a href="javascript:alert(1)">링크</a><img src="https://example.com/a.png"></p>' +
        '<ol type="a" start="4"><li>항목</li></ol>',
    );
    expect(plain(validateShape(editor.getJSON()))).toEqual({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "링크" }] },
        {
          type: "ordered_list",
          attrs: { start: 4 },
          content: [
            {
              type: "list_item",
              content: [{ type: "paragraph", content: [{ type: "text", text: "항목" }] }],
            },
          ],
        },
      ],
    });
  });

  it("일부만 굵은 루비도 읽기를 한 번만 보인다", () => {
    const ruby = { type: "ruby", attrs: { reading: "무림" } } as const;
    const editor = open({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", marks: [{ type: "bold" }, ruby], text: "武" },
            { type: "text", marks: [ruby], text: "林" },
          ],
        },
      ],
    });
    expect(editor.view.dom.querySelectorAll("rt")).toHaveLength(1);
    expect(editor.state.doc.textContent).toBe("武林");
  });

  it("글을 바꿔도 앞부분의 커서가 그대로고, 바꾼 것을 되돌리지 않는다", () => {
    const paragraph = (text: string) =>
      ({ type: "paragraph", content: [{ type: "text", text }] }) as const;
    const editor = open({ type: "doc", content: [paragraph("첫 문단"), paragraph("둘째")] });
    editor.commands.setTextSelection(3);
    replaceDoc(editor, { type: "doc", content: [paragraph("첫 문단"), paragraph("다른 글")] });
    expect(editor.state.selection.from).toBe(3);
    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe("첫 문단다른 글");
  });
});
