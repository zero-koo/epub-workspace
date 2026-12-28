// @vitest-environment jsdom
import { checkBody } from "@epub/backend/convex/lib/chapterBody.js";
import { type ChapterDoc, type ChapterNode, validateShape } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import { assert, property } from "fast-check";
import { expect, it } from "vitest";
import { countCharacters } from "../../lib/format.js";
import { writeBody } from "../writing/body.js";
import { charactersOf } from "../writing/editorValue.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { countsOf } from "./count.js";
import { MAX_CHARACTERS } from "./index.js";

const images = createImageUrls(() => Promise.resolve([]));

/** 편집기로 연 글을 센 것과, 저장할 본문. */
function open(doc: ChapterDoc) {
  const editor = createManuscriptEditor(doc, images);
  try {
    const node = editor.state.doc;
    return { counts: countsOf(node), inStatusBar: charactersOf(node), body: writeBody(editor) };
  } finally {
    editor.destroy();
  }
}

function textsOf(node: ChapterNode): string[] {
  if (node.type === "text") {
    return [node.text];
  }
  return "content" in node ? (node.content ?? []).flatMap(textsOf) : [];
}

const textDoc = (text: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

it("어떤 문서든 단어 수가 서버의 셈과 같고, 글자 수가 저장되는 글자와 상태 줄의 수와 같다", async () => {
  await assert(
    property(chapterDocs(), (doc) => {
      const { counts, inStatusBar, body } = open(doc);
      expect(counts.words).toBe(checkBody(body).wordCount);
      const saved = textsOf(JSON.parse(body)).join("");
      expect(counts.characters).toBe(countCharacters(saved));
      expect(counts.characters).toBe(inStatusBar);
      expect(counts.charactersWithoutSpaces).toBe(countCharacters(saved.replaceAll(/\s/gu, "")));
    }),
  );
});

it("마크는 단어를 나누지 않고 줄바꿈은 나눈다. 비운 문단은 문단으로 세지 않는다", () => {
  const { counts } = open({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "1화 봄" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "봄" },
          { type: "text", text: "밤", marks: [{ type: "bold" }] },
          { type: "hard_break" },
          { type: "text", text: "𠮷 끝" },
        ],
      },
      { type: "paragraph" },
      { type: "horizontal_rule" },
      {
        type: "image",
        attrs: { src: "asset", alt: "" },
        content: [{ type: "text", text: "캡션" }],
      },
    ],
  });
  expect(counts).toEqual({
    characters: 11,
    charactersWithoutSpaces: 9,
    words: 6,
    paragraphs: 1,
    images: 1,
  });
});

it("화면에 적은 상한이 서버가 받는 가장 긴 챕터다", () => {
  expect(() => validateShape(textDoc("가".repeat(MAX_CHARACTERS)))).not.toThrow();
  expect(() => validateShape(textDoc("가".repeat(MAX_CHARACTERS + 1)))).toThrow("text-too-long");
});
