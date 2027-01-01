// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { Buffer } from "node:buffer";
import type { Block, ChapterDoc, Inline } from "@epub/chapter";
import { type Book, type BookAsset, bookIdentifier } from "../src/index.js";

export const OPTIONS = {
  identifier: bookIdentifier("jd7bq2x0v9k3m5n8p1r4s6t7w9y2z5a8"),
  modifiedAt: Date.UTC(2026, 11, 26),
};

export const say = (text: string): Block => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
export const image = (src: string, content: Inline[] = []): Block => ({
  type: "image",
  attrs: { src, alt: "그림" },
  content,
});
export const doc = (first: Block, ...rest: ChapterDoc["content"][number][]): ChapterDoc => ({
  type: "doc",
  content: [first, ...rest],
});

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
export const png = (id: string): BookAsset => ({ id, mediaType: "image/png", data: PNG });

export const bookOf = (changes: Partial<Book> = {}): Book => ({
  title: "검은 별",
  language: "ko",
  metadata: { subjects: [], contributors: [] },
  chapters: [
    { title: "1화", doc: doc(say("첫 문장.")) },
    { title: "2화", doc: doc(say("둘째 문장.")) },
    { title: "3화", doc: doc(say("셋째 문장.")) },
  ],
  assets: [],
  ...changes,
});

/** 정렬마다 문단 하나와 제목 하나, 첨자 둘, 첨자가 든 루비. */
export const STYLED: readonly [Block, ...Block[]] = [
  {
    type: "heading",
    attrs: { level: 1, align: "center" },
    content: [{ type: "text", text: "장" }],
  },
  ...(["left", "center", "right", "justify"] as const).map(
    (align): Block => ({
      type: "paragraph",
      attrs: { align },
      content: [{ type: "text", text: `${align}  두 칸` }],
    }),
  ),
  {
    type: "paragraph",
    content: [
      { type: "text", text: "x" },
      { type: "text", text: "2", marks: [{ type: "superscript" }] },
      { type: "text", text: "2", marks: [{ type: "bold" }, { type: "subscript" }] },
      {
        type: "text",
        text: "漢",
        marks: [{ type: "ruby", attrs: { reading: "한" } }, { type: "superscript" }],
      },
    ],
  },
];
