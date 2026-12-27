import type { ChapterNode } from "@epub/chapter";
import { type BookTocEntry, type ParsedEpub, parseEpub } from "@epub/epub";
import { checkFixture } from "@epub/epub-validate/testing";
import { describe, expect, it } from "vitest";
import { comparable } from "../src/comparable.js";
import { font as makeFont } from "../src/synthetic.js";
import { build, READABLE, sanitized, syntheticBook } from "./bookFiles.js";

/** 목차를 `제목@챕터(하위 항목)` 으로 줄인 것. */
const outline = (toc: readonly BookTocEntry[] = []): string =>
  toc
    .map(({ title, chapter, children }) => {
      const below = children.length > 0 ? `(${outline(children)})` : "";
      return `${title}${chapter === undefined ? "" : `@${chapter}`}${below}`;
    })
    .join(" ");

interface Expected {
  chapters: number;
  /** 첫 챕터와 마지막 챕터의 제목. */
  titles: [first: string, last: string];
  /** 목차의 항목 수. 적지 않으면 챕터 수와 같다. */
  tocEntries?: number;
  assets?: number;
  cover?: string;
  /** 처음 읽을 때 나오는 경고와 그 수의 합. */
  warnings?: Record<string, number>;
  text: string;
}

/** 왕복은 처음 읽을 때 잃은 것을 보지 못한다. 그래서 책마다 읽혀야 하는 것을 따로 적어 둔다. */
const EXPECTED: Record<string, Expected> = {
  "minimal-3.epub": { chapters: 1, titles: ["1화", "1화"], text: "본문." },
  "multi-chapter-korean.epub": {
    chapters: 24,
    titles: ["1화", "24화"],
    tocEntries: 26,
    text: "그는 또렷이, 그러나 낮게 말했다. 주석",
  },
  "long-series.epub": { chapters: 1200, titles: ["1화", "1200화"], text: "별이" },
  "with-images.epub": {
    chapters: 2,
    titles: ["1화", "2화"],
    assets: 5,
    cover: "EPUB/img/표지.png",
    warnings: { "structure-lowered": 1 },
    text: "붉은 네모",
  },
  "with-ruby.epub": { chapters: 1, titles: ["1화", "1화"], text: "漢字를 읽는다." },
  "heavy-footnotes.epub": { chapters: 2, titles: ["1화", "2화"], text: "120번 각주." },
  "legacy-2.epub": {
    chapters: 3,
    titles: ["1부", "3화"],
    tocEntries: 4,
    assets: 1,
    cover: "OEBPS/cover.png",
    text: "옛 책의 첫 문단.",
  },
  "obfuscated-fonts.epub": {
    chapters: 1,
    titles: ["1화", "1화"],
    assets: 1,
    text: "글꼴이 든 책.",
  },
  "crlf-mixed.epub": {
    chapters: 1,
    titles: ["1화", "1화"],
    warnings: { "structure-lowered": 1 },
    text: "여러 줄로 적은 문단.",
  },
  "nfc-vs-nfd-hangul.epub": {
    chapters: 2,
    titles: ["일화".normalize("NFD"), "이화"],
    assets: 1,
    text: "각주와 한글".normalize("NFD"),
  },
  "mojibake-declared.epub": {
    chapters: 1,
    titles: ["1화", "1화"],
    text: "똠방각하 펲시콜라.",
  },
  "edge/polyglot-image.epub": { chapters: 1, titles: ["1화", "1화"], assets: 1, text: "" },
  "edge/svg-with-script.epub": { chapters: 1, titles: ["1화", "1화"], assets: 1, text: "" },
  "edge/malicious-svg.epub": { chapters: 1, titles: ["1화", "1화"], assets: 8, text: "" },
  "real/gutenberg-en-epub2.epub": {
    chapters: 2,
    titles: ["The Yellow Wallpaper", "THE FULL PROJECT GUTENBERG™ LICENSE"],
    assets: 1,
    cover: "OEBPS/8096561998329975634_cover.jpg",
    text: "John and myself",
  },
  "real/gutenberg-en-short.epub": {
    chapters: 3,
    titles: ["The Gift of the Magi", "THE FULL PROJECT GUTENBERG™ LICENSE"],
    tocEntries: 2,
    assets: 1,
    cover: "OEBPS/1331907069144439775_7256-cover.png",
    text: "One dollar and eighty-seven",
  },
  "real/wikisource-kr-classical.epub": {
    chapters: 3,
    titles: ["표지", "정보"],
    assets: 6,
    warnings: {
      "structure-lowered": 2,
      "table-lowered": 2,
      "formatting-removed": 20,
      "link-removed": 9,
    },
    text: "異乎中國",
  },
  "real/wikisource-kr-poems.epub": {
    chapters: 129,
    titles: ["표지", "정보"],
    assets: 4,
    warnings: {
      "structure-lowered": 2,
      "table-lowered": 12,
      "formatting-removed": 4,
      "link-removed": 270,
    },
    text: "나 보기가 역겨워",
  },
};

const countEntries = (toc: readonly BookTocEntry[] = []): number =>
  toc.reduce((sum, { children }) => sum + 1 + countEntries(children), 0);

/** 읽은 책을 `EXPECTED` 와 같은 모양으로 줄인 것. */
function summaryOf({ book, warnings }: ParsedEpub) {
  const counts: Record<string, number> = {};
  for (const { code, count } of warnings) {
    counts[code] = (counts[code] ?? 0) + count;
  }
  return {
    chapters: book.chapters.length,
    titles: [book.chapters.at(0)?.title, book.chapters.at(-1)?.title],
    tocEntries: countEntries(book.toc),
    assets: book.assets.length,
    cover: book.coverId,
    warnings: counts,
  };
}

const textOf = (node: ChapterNode): string => {
  if (node.type === "text") {
    return node.text;
  }
  return "content" in node ? (node.content ?? []).map(textOf).join("") : "";
};

it("읽을 수 있는 픽스처마다 읽혀야 하는 것이 적혀 있다", () => {
  expect(new Set(READABLE.map(([name]) => name))).toEqual(new Set(Object.keys(EXPECTED)));
});

it.concurrent.each(READABLE)("%s 를 읽고, 만들고, 다시 읽어도 같다", async (name, read) => {
  const parsed = await parseEpub(await read());
  const book = await sanitized(parsed.book);
  const { text, ...expected } = EXPECTED[name]!;
  expect(summaryOf(parsed)).toEqual({
    tocEntries: expected.chapters,
    assets: 0,
    cover: undefined,
    warnings: {},
    ...expected,
  });
  expect(book.chapters.map(({ doc }) => textOf(doc)).join("\n")).toContain(text);

  const epub = await build(book);
  const again = await parseEpub(epub);
  expect(await comparable(await sanitized(again.book))).toEqual(await comparable(book));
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

  it("본문의 굵게와 기울임", async () => {
    const marksOf = async (name: string) =>
      [
        ...JSON.stringify((await read(name)).chapters).matchAll(
          /"marks":\[\{"type":"(?<type>\w+)"\}\],"text":"(?<text>[^"]+)"/gu,
        ),
      ].map(({ groups }) => `${groups?.type} ${groups?.text}`);
    expect(await marksOf("legacy-2.epub")).toEqual(["bold 첫", "italic 기울인 문단."]);
    expect((await marksOf("multi-chapter-korean.epub")).slice(0, 2)).toEqual([
      "bold 또렷이",
      "italic 낮게",
    ]);
  });

  it("각주 120개와 표시가 짝지어진다", async () => {
    const [chapter] = (await read("heavy-footnotes.epub")).chapters;
    const json = JSON.stringify(chapter?.doc);
    expect(json.match(/"type":"footnote"/gu)).toHaveLength(120);
    expect(json.match(/"type":"footnote_block"/gu)).toHaveLength(120);
  });

  it("난독화를 푼 폰트", async () => {
    const [font] = (await read("obfuscated-fonts.epub")).assets;
    expect(font).toEqual({
      id: "EPUB/font/body.woff2",
      mediaType: "font/woff2",
      data: new Uint8Array(makeFont()),
    });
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
