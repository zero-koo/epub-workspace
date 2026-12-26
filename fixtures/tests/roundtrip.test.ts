import type { ChapterNode } from "@epub/chapter";
import { type BookTocEntry, parseEpub } from "@epub/epub";
import { checkFixture } from "@epub/epub-validate/testing";
import { describe, expect, it } from "vitest";
import { comparable } from "../src/comparable.js";
import { build, READABLE, syntheticBook } from "./bookFiles.js";

/** 목차를 `제목@챕터(하위 항목)` 으로 줄인 것. */
const outline = (toc: readonly BookTocEntry[] = []): string =>
  toc
    .map(({ title, chapter, children }) => {
      const below = children.length > 0 ? `(${outline(children)})` : "";
      return `${title}${chapter === undefined ? "" : `@${chapter}`}${below}`;
    })
    .join(" ");

/** 왕복은 아무것도 못 읽어도 통과한다. 그래서 책마다 제대로 읽혔는지를 따로 적어 둔다. */
const EXPECTED: Record<string, { chapters: number; assets?: number; text: string }> = {
  "minimal-3.epub": { chapters: 1, text: "본문." },
  "multi-chapter-korean.epub": { chapters: 24, text: "그는 또렷이, 그러나 낮게 말했다. 주석" },
  "long-series.epub": { chapters: 1200, text: "별이" },
  "with-images.epub": { chapters: 2, assets: 5, text: "붉은 네모" },
  "with-ruby.epub": { chapters: 1, text: "漢字를 읽는다." },
  "heavy-footnotes.epub": { chapters: 2, text: "120번 각주." },
  "legacy-2.epub": { chapters: 3, assets: 1, text: "옛 책의 첫 문단." },
  "obfuscated-fonts.epub": { chapters: 1, assets: 1, text: "글꼴이 든 책." },
  "crlf-mixed.epub": { chapters: 1, text: "여러 줄로 적은 문단." },
  "nfc-vs-nfd-hangul.epub": { chapters: 2, assets: 1, text: "각주와 한글".normalize("NFD") },
  "mojibake-declared.epub": { chapters: 1, text: "똠방각하 펲시콜라." },
  "edge/polyglot-image.epub": { chapters: 1, assets: 1, text: "" },
  "real/gutenberg-en-short.epub": { chapters: 3, assets: 1, text: "One dollar and eighty-seven" },
  "real/gutenberg-en-epub2.epub": { chapters: 2, assets: 1, text: "John and myself" },
  "real/wikisource-kr-classical.epub": { chapters: 3, assets: 6, text: "異乎中國" },
  "real/wikisource-kr-poems.epub": { chapters: 129, assets: 4, text: "나 보기가 역겨워" },
};

const textOf = (node: ChapterNode): string => {
  if (node.type === "text") {
    return node.text;
  }
  return "content" in node ? (node.content ?? []).map(textOf).join("") : "";
};

it.concurrent.each(READABLE)("%s 를 읽고, 만들고, 다시 읽어도 같다", async (name, read) => {
  const { book } = await parseEpub(await read());
  const { chapters, assets = 0, text } = EXPECTED[name] ?? {};
  expect({ chapters: book.chapters.length, assets: book.assets.length }).toEqual({
    chapters,
    assets,
  });
  expect(book.chapters.map(({ doc }) => textOf(doc)).join("\n")).toContain(text);

  const epub = await build(book);
  const again = await parseEpub(epub);
  expect(await comparable(again.book)).toEqual(await comparable(book));
  expect(again.warnings).toEqual([]);
  expect(await checkFixture(`built/${name}`, epub)).toEqual([]);
});

describe("합성 픽스처에서 읽은 것", () => {
  const read = async (name: string) => (await parseEpub(await syntheticBook(name))).book;

  it("겹친 목차와 메타데이터", async () => {
    const { title, metadata, toc } = await read("multi-chapter-korean.epub");
    const range = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, at) => `${from + at}화@${from + at - 1}`).join(" ");
    expect(title).toBe("검은 별 & 바다");
    expect(outline(toc)).toBe(
      `1부 겨울(${range(1, 8)}) 2부 바다(${range(9, 16)}) 3부 별@16(${range(18, 24)})`,
    );
    expect(metadata).toEqual({
      author: "김하나",
      publisher: "가상 출판사",
      isbn: "9788900000001",
      description: "첫 줄.\n\n셋째 줄.",
      subjects: ["무협", "모험"],
      contributors: [{ name: "이두리", role: "ill" }],
    });
  });

  it("EPUB 2 의 NCX, 표지, 역할", async () => {
    const { metadata, toc, coverId, language } = await read("legacy-2.epub");
    expect(outline(toc)).toBe("1부@0(1화@0 2화@1) 3화@2");
    expect([metadata.author, metadata.contributors]).toEqual([
      "박셋",
      [{ name: "최넷", role: "trl" }],
    ]);
    expect([coverId, language]).toEqual(["OEBPS/cover.png", "ko"]);
  });

  it("각주 120개와 표시가 짝지어진다", async () => {
    const [chapter] = (await read("heavy-footnotes.epub")).chapters;
    const json = JSON.stringify(chapter?.doc);
    expect(json.match(/"type":"footnote"/gu)).toHaveLength(120);
    expect(json.match(/"type":"footnote_block"/gu)).toHaveLength(120);
  });

  it("난독화를 푼 폰트", async () => {
    const [font] = (await read("obfuscated-fonts.epub")).assets;
    expect(font).toMatchObject({ mediaType: "font/woff2" });
    const start = typeof font?.data === "function" ? undefined : font?.data.subarray(0, 4);
    expect(new TextDecoder().decode(start)).toBe("wOF2");
  });

  it("줄 끝이 섞여도 CR 이 남지 않는다", async () => {
    expect(JSON.stringify(await read("crlf-mixed.epub"))).not.toContain("\\r");
  });

  it("바이트가 같은 이미지 둘은 저마다의 자리를 가리킨다", async () => {
    const [first] = (await read("with-images.epub")).chapters;
    const sources = first?.doc.content.flatMap((block) =>
      block.type === "image" ? [block.attrs.src] : [],
    );
    expect(sources).toEqual(["EPUB/img/a b.png", "EPUB/img/copy.png"]);
  });
});

it.concurrent.each<[name: string, issues: string[]]>([
  ["minimal-3.epub", []],
  ["multi-chapter-korean.epub", []],
  ["with-images.epub", ["PKG-010"]],
  ["with-ruby.epub", []],
  ["heavy-footnotes.epub", []],
  ["legacy-2.epub", []],
  // 난독화한 폰트는 검사하지 못했다는 안내다.
  ["obfuscated-fonts.epub", ["RSC-004"]],
  ["crlf-mixed.epub", []],
  ["nfc-vs-nfd-hangul.epub", []],
])("%s 자체도 epubcheck 를 통과한다", async (name, issues) => {
  expect(await checkFixture(name, await syntheticBook(name))).toEqual(issues);
});
