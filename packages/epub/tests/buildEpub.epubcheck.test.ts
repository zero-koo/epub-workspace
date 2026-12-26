import { Buffer } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chapterDocs } from "@epub/chapter/testing";
import {
  assertNoUnexpectedIssues,
  openToolchain,
  readKnownWarnings,
  validateEpub,
} from "@epub/epub-validate";
import { sample } from "fast-check";
import { describe, expect, it } from "vitest";
import { type Book, buildEpub } from "../src/index.js";
import { bookOf, doc, image, OPTIONS, png, say } from "./sampleBook.js";

describe("epubcheck", () => {
  async function check(fixture: string, book: Book) {
    const folder = await mkdtemp(join(tmpdir(), "build-test-"));
    try {
      const path = join(folder, fixture);
      await writeFile(path, buildEpub(book, OPTIONS));
      const outcome = await validateEpub(await openToolchain(), path);
      assertNoUnexpectedIssues(fixture, outcome, await readKnownWarnings());
      return outcome.status === "checked" ? outcome.issues.map(({ code }) => code) : [];
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  it.each<[string, Book]>([
    ["short.epub", bookOf()],
    [
      "images-and-cover.epub",
      bookOf({
        metadata: {
          author: "지은이",
          publisher: "출판사",
          isbn: "9788900000001",
          description: "소개\n\n둘째 줄",
          subjects: ["무협"],
          contributors: [{ name: "그린이", role: "ill" }],
        },
        coverId: "표지 #1?.png",
        chapters: [
          {
            title: "1화",
            doc: doc(image("그림/a b"), image("svg", [{ type: "text", text: "캡션" }])),
          },
        ],
        assets: [
          png("표지 #1?.png"),
          png("그림/a b"),
          {
            id: "svg",
            mediaType: "image/svg+xml",
            data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'),
          },
        ],
      }),
    ],
    [
      "ruby-and-footnotes.epub",
      bookOf({
        chapters: [
          {
            title: "",
            doc: doc(
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "漢字",
                    marks: [{ type: "ruby", attrs: { reading: "한자" } }],
                  },
                  { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "n1" } }] },
                ],
              },
              { type: "horizontal_rule" },
              { type: "footnote_block", attrs: { id: "n1" }, content: [say("각주")] },
            ),
          },
        ],
      }),
    ],
    [
      "font.epub",
      bookOf({
        // epubcheck 는 폰트의 앞부분만 본다.
        assets: [
          { id: "font", mediaType: "font/woff2", data: Buffer.from("wOF2".padEnd(48, "\0")) },
        ],
      }),
    ],
  ])("%s 에 오류도 경고도 없다", { timeout: 60_000 }, async (fixture, book) => {
    expect(await check(fixture, book)).toEqual([]);
  });

  it("노드와 마크를 섞은 챕터 100개에 오류도 경고도 없다", { timeout: 60_000 }, async () => {
    const docs = await sample(chapterDocs(), { numRuns: 100, seed: 27 });
    const chapters = docs.map((content, at) => ({
      title: `${at + 1}화`,
      doc: content,
    }));
    const ids = Array.from(
      JSON.stringify(chapters).matchAll(/"src":"(?<id>\w+)"/gu),
      ({ groups }) => groups!.id!,
    );
    const assets = [...new Set(ids)].map(png);
    expect(assets.length).toBeGreaterThan(10);
    expect(await check("every-node.epub", bookOf({ chapters, assets }))).toEqual([]);
  });

  it("고친 제목과 언어, 묶는 제목이 든 목차에 오류가 없다", { timeout: 60_000 }, async () => {
    const book = bookOf({
      title: "검은\u000B별",
      language: "ko_KR",
      toc: [
        { title: "1부\u0000", children: [{ title: "1화", chapter: 0, children: [] }] },
        { title: "2화", chapter: 1, children: [{ title: "3화", chapter: 2, children: [] }] },
      ],
    });
    expect(await check("repaired.epub", book)).toEqual([]);
  });

  it("스파인과 순서가 다른 목차는 알려진 경고만 난다", { timeout: 60_000 }, async () => {
    const toc = [2, 0, 1].map((chapter) => ({ title: `${chapter}`, chapter, children: [] }));
    expect(new Set(await check("reordered-toc.epub", bookOf({ toc })))).toEqual(
      new Set(["NAV-011"]),
    );
  });
});
