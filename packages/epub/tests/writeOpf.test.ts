import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openToolchain, validateEpub } from "@epub/epub-validate";
import {
  array,
  assert,
  constantFrom,
  oneof,
  property,
  record,
  string,
  stringMatching,
} from "fast-check";
import { describe, expect, it } from "vitest";
import {
  bookIdentifier,
  OpfError,
  type OpfErrorCode,
  type OpfInput,
  readOpf,
  writeEpubZip,
  writeNav,
  writeOpf,
} from "../src/index.js";

const PATH = "OEBPS/content.opf";
const XHTML = "application/xhtml+xml";

const chapters = (count: number) =>
  Array.from({ length: count }, (_, index) => `OEBPS/text/${index + 1}화.xhtml`);

const input = (changes: Partial<OpfInput> = {}): OpfInput => ({
  identifier: bookIdentifier("jd7bq2x0v9k3m5n8p1r4s6t7w9y2z5a8"),
  modifiedAt: Date.UTC(2026, 11, 26, 1, 2, 3, 456),
  title: "검은 <별> & 바다",
  language: "ko",
  metadata: {
    author: "지은이",
    publisher: "출판사",
    isbn: "978-89-000-0000-1",
    description: "첫 줄\n\n둘째 줄 ]]>",
    subjects: ["무협", "역사"],
    contributors: [
      { name: "그린이", role: "ill" },
      { name: "고친이", role: "교정, 교열" },
      { name: "도운이", role: "" },
      { name: "함께 쓴 이", role: "aut" },
    ],
  },
  manifest: [
    { path: "OEBPS/nav.xhtml", mediaType: XHTML },
    { path: "OEBPS/img/표지.png", mediaType: "image/png" },
    ...chapters(2).map((path) => ({ path, mediaType: XHTML })),
  ],
  spine: chapters(2),
  coverPath: "OEBPS/img/표지.png",
  navPath: "OEBPS/nav.xhtml",
  ...changes,
});

function expected({ identifier, modifiedAt: _, navPath, ...contents }: OpfInput) {
  const { isbn } = contents.metadata;
  return {
    ...contents,
    spine: [...contents.spine, navPath],
    uniqueIdentifier: identifier,
    identifiers: [identifier, ...(isbn === undefined ? [] : [`urn:isbn:${isbn}`])],
    omittedSpineItems: 0,
    fixedLayout: [],
    mediaOverlays: [],
    scripted: [],
    isRightToLeft: false,
    isVertical: false,
    toc: { format: "nav", path: navPath },
  };
}

describe("쓰고 읽기", () => {
  it("메타데이터, 표지, 순서가 그대로다", () => {
    expect(readOpf(writeOpf(input(), PATH), PATH)).toEqual(expected(input()));
  });

  it("OPF 를 어디에 두어도 그대로다", () => {
    for (const path of ["content.opf", "a/b/content.opf", "OEBPS/text/content.opf"]) {
      expect(readOpf(writeOpf(input(), path), path)).toEqual(expected(input()));
    }
  });

  it("아무 메타데이터나 그대로다", async () => {
    const lines = string({
      unit: oneof(
        constantFrom("\n", "\t", " ", "<", "&", ">", '"', "'", "]", "가"),
        string({ unit: "grapheme" }),
      ),
    })
      .filter((text) => !/[^\t\n\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u.test(text))
      .map((text) => text.replaceAll(/^[ \t\n]+|[ \t\n]+$/gu, ""))
      .filter((text) => text !== "");
    const line = lines.map((text) => text.replaceAll("\n", "-"));
    const metadata = record(
      {
        author: line,
        publisher: line,
        isbn: stringMatching(/^[0-9X-]{1,17}$/u),
        description: lines,
        subjects: array(line),
        contributors: array(record({ name: line, role: oneof(line, constantFrom("", "ill")) })),
      },
      { requiredKeys: ["subjects", "contributors"] },
    );
    await assert(
      property(line, line, metadata, (title, language, given) => {
        const book = input({ title, language, metadata: given });
        expect(readOpf(writeOpf(book, PATH), PATH)).toEqual(expected(book));
      }),
      { numRuns: 500 },
    );
  });

  it("스파인 1 000개를 순서대로 다룬다", () => {
    // 매니페스트의 순서와 다르게 읽는다.
    const paths = chapters(1000);
    const manifest = [...input().manifest.slice(0, 2)].concat(
      paths.map((path) => ({ path, mediaType: XHTML })),
    );
    const spine = paths.toReversed();
    expect(readOpf(writeOpf(input({ manifest, spine }), PATH), PATH).spine).toEqual([
      ...spine,
      input().navPath,
    ]);
  });
});

describe("쓴 결과", () => {
  it("고유 식별자, 언어, 고친 시각이 있다", () => {
    const xml = writeOpf(input(), PATH);
    expect(xml).toContain('unique-identifier="book-id"');
    expect(xml).toContain(`<dc:identifier id="book-id">${input().identifier}</dc:identifier>`);
    expect(xml).toContain("<dc:language>ko</dc:language>");
    expect(xml).toContain('<meta property="dcterms:modified">2026-12-26T01:02:03Z</meta>');
  });

  it("목차 문서를 읽는 순서에 끼지 않게 스파인 끝에 넣는다", () => {
    const itemrefs = writeOpf(input(), PATH).match(/<itemref[^>]*>/gu);
    expect(itemrefs).toEqual([
      '<itemref idref="item-3"/>',
      '<itemref idref="item-4"/>',
      '<itemref idref="item-1" linear="no"/>',
    ]);
  });

  it("같은 입력이면 같고, 시각은 받은 값만 쓴다", () => {
    expect(writeOpf(input(), PATH)).toBe(writeOpf(input(), PATH));
    expect(writeOpf(input({ modifiedAt: 0 }), PATH)).toContain("1970-01-01T00:00:00Z");
  });

  it("빈 메타데이터는 적지 않는다", () => {
    const blank = {
      author: "",
      publisher: " ",
      isbn: " ",
      description: "\n",
      subjects: [""],
      contributors: [{ name: " ", role: "ill" }],
    };
    expect(readOpf(writeOpf(input({ metadata: blank }), PATH), PATH).metadata).toEqual({
      subjects: [],
      contributors: [],
    });
  });

  it("ISBN 에 urn:isbn: 을 두 번 붙이지 않는다", () => {
    const metadata = { isbn: "urn:isbn:9788900000001", subjects: [], contributors: [] };
    expect(writeOpf(input({ metadata }), PATH)).toContain(">urn:isbn:9788900000001<");
  });

  it.each([
    ["스파인", { spine: ["OEBPS/none.xhtml"] }],
    ["표지", { coverPath: "OEBPS/none.png" }],
    ["목차 문서", { navPath: "OEBPS/none.xhtml" }],
  ])("매니페스트에 없는 %s 는 거절한다", (_, changes) => {
    expect(() => writeOpf(input(changes), PATH)).toThrow(new OpfError("unknown-item"));
  });

  it.each<[OpfErrorCode, Partial<OpfInput>]>([
    ["missing-title", { title: " " }],
    ["missing-language", { language: "" }],
    ["duplicate-item", { manifest: [...input().manifest, ...input().manifest] }],
    ["duplicate-item", { spine: [...input().spine, ...input().spine] }],
    ["duplicate-item", { spine: [...input().spine, input().navPath] }],
  ])("깨진 OPF 대신 %s 를 던진다", (code, changes) => {
    expect(() => writeOpf(input(changes), PATH)).toThrow(new OpfError(code));
  });

  it("epubcheck 가 오류도 경고도 내지 않는다", { timeout: 60_000 }, async () => {
    const page = (title: string, body: string) =>
      new TextEncoder().encode(
        `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`,
      );
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      ),
      (char) => char.charCodeAt(0),
    );
    const [first, second] = ["OEBPS/text/1화.xhtml", "OEBPS/text/2화.xhtml"] as const;
    const nav = writeNav({
      path: input().navPath,
      language: "ko",
      toc: [
        { title: "1화", target: { path: first }, children: [] },
        { title: "2화", target: { path: second }, children: [] },
      ],
      landmarks: { bodyStart: first },
    });
    const epub = writeEpubZip([
      {
        path: "META-INF/container.xml",
        data: new TextEncoder().encode(
          `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${PATH}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
        ),
      },
      { path: PATH, data: new TextEncoder().encode(writeOpf(input(), PATH)) },
      { path: input().navPath, data: new TextEncoder().encode(nav) },
      { path: "OEBPS/img/표지.png", data: png },
      ...chapters(2).map((path) => ({ path, data: page("화", "<p>본문</p>") })),
    ]);
    const folder = await mkdtemp(join(tmpdir(), "opf-test-"));
    try {
      const path = join(folder, "book.epub");
      await writeFile(path, epub);
      expect(await validateEpub(await openToolchain(), path)).toEqual({
        status: "checked",
        issues: [],
        omittedIssues: 0,
      });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("bookIdentifier", () => {
  it("다른 구현이 계산한 UUIDv5 와 같다", () => {
    // python3: uuid.uuid5(uuid.UUID("6b24d59b-a0d9-4a04-b143-2ab5b495ecf5"), "jd7b…")
    expect(bookIdentifier("jd7bq2x0v9k3m5n8p1r4s6t7w9y2z5a8")).toBe(
      "urn:uuid:6e1012a8-29fe-5ac0-b9ef-78d1998dbc92",
    );
  });
});
