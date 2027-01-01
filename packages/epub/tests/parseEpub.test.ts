import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { deflateRawSync } from "node:zlib";
import { type Block, normalize, validateShape } from "@epub/chapter";
import { XmlError } from "@epub/xml";
import { describe, expect, it } from "vitest";
import {
  type Book,
  type BookWarning,
  type BookWarningCode,
  buildEpub,
  EpubError,
  OpfError,
  type ParsedEpub,
  parseEpub,
  ZipError,
} from "../src/index.js";
import { bytes, CONTAINER, type EpubParts, epub, item, page, zip } from "./epubFile.js";
import { deflated, rawZip, stored } from "./rawZip.js";
import { bookOf, doc, image, OPTIONS, png, STYLED } from "./sampleBook.js";

const read = async (parts: EpubParts) => await parseEpub(await epub(parts));

/** 거절한 오류의 이름과 코드. 읽혔으면 `undefined` 다. */
async function refusal(archive: Uint8Array): Promise<string | undefined> {
  try {
    await parseEpub(archive);
  } catch (error) {
    if (
      error instanceof EpubError ||
      error instanceof OpfError ||
      error instanceof XmlError ||
      error instanceof ZipError
    ) {
      return `${error.name} ${error.code}`;
    }
    throw error;
  }
}

const textOf = (value: unknown): string =>
  Array.from(
    JSON.stringify(value).matchAll(/"text":"(?<text>[^"]*)"/gu),
    ({ groups }) => groups?.text,
  ).join("");

const textsOf = ({ book }: ParsedEpub) => book.chapters.map((chapter) => textOf(chapter.doc));

const warningsOf = ({ warnings }: ParsedEpub, code: BookWarningCode) =>
  warnings.filter((warning) => warning.code === code);

/** 압축률 상한에 먼저 걸리지 않는 3 MB. */
const incompressible = randomBytes(1_500_000).toString("hex");

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const NAV_ITEM = item("nav.xhtml", "application/xhtml+xml", 'properties="nav"');
const NCX_ITEM = item("toc.ncx", "application/x-dtbncx+xml");

const nav = (toc: string, landmarks = "") =>
  page(`<nav epub:type="toc"><ol>${toc}</ol></nav>
    <nav epub:type="landmarks"><ol>${landmarks}</ol></nav>`);

const ncx = (points: string) =>
  `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${points}</navMap></ncx>`;

const point = (title: string, src: string, children = "") =>
  `<navPoint><navLabel><text>${title}</text></navLabel><content src="${src}"/>${children}</navPoint>`;

describe("EPUB 2 와 EPUB 3", () => {
  const chapters = {
    "표지.xhtml": page('<div><img src="img/cover.jpg" alt="표지"/></div>'),
    "text/1.xhtml": page('<p>첫째</p><p><img src="../img/%EA%B7%B8%EB%A6%BC.png" alt="그림"/></p>'),
    "text/2.xhtml": page("<p>둘째</p>"),
  };
  const files = { "OEBPS/img/cover.jpg": JPEG, "OEBPS/img/그림.png": PNG };
  const images = item("img/그림.png", "image/png");
  const common = `<dc:title>책</dc:title><dc:language>ko</dc:language>
    <dc:identifier id="uid">urn:uuid:1</dc:identifier><dc:identifier>urn:isbn:9788900000001</dc:identifier>`;

  const epub3 = () =>
    read({
      chapters,
      metadata: `${common}<dc:creator>지은이</dc:creator><dc:contributor id="c">옮긴이</dc:contributor>
        <meta refines="#c" property="role" scheme="marc:relators">trl</meta>`,
      manifest: `${NAV_ITEM}${images}${item("img/cover.jpg", "image/jpeg", 'properties="cover-image"')}`,
      files: {
        ...files,
        "OEBPS/nav.xhtml": nav(
          `<li><a href="표지.xhtml">표지</a></li>
           <li><span>1부</span><ol><li><a href="text/1.xhtml#a">1화</a></li><li><a href="text/2.xhtml">2화</a></li></ol></li>`,
          '<li><a epub:type="cover" href="표지.xhtml">표지</a></li>',
        ),
      },
    });
  const epub2 = () =>
    read({
      chapters,
      metadata: `${common}<dc:creator xmlns:opf="http://www.idpf.org/2007/opf" opf:role="aut">지은이</dc:creator>
        <dc:contributor xmlns:opf="http://www.idpf.org/2007/opf" opf:role="trl">옮긴이</dc:contributor>
        <meta name="cover" content="img/cover.jpg"/>`,
      manifest: `${NCX_ITEM}${images}${item("img/cover.jpg", "image/jpeg")}`,
      spineAttributes: 'toc="toc.ncx"',
      guide: '<guide><reference type="Cover" href="표지.xhtml"/></guide>',
      files: {
        ...files,
        "OEBPS/toc.ncx": ncx(
          point("표지", "표지.xhtml") +
            `<navPoint><navLabel><text>1부</text></navLabel>${point("1화", "text/1.xhtml#a")}${point("2화", "text/2.xhtml")}</navPoint>`,
        ),
      },
    });

  it("같은 모양의 책으로 읽는다", async () => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const expected = {
      book: {
        title: "책",
        language: "ko",
        metadata: {
          author: "지은이",
          isbn: "9788900000001",
          subjects: [],
          contributors: [{ name: "옮긴이", role: "trl" }],
        },
        chapters: [
          {
            title: "1화",
            doc: {
              type: "doc",
              content: [
                paragraph("첫째"),
                { type: "image", attrs: { src: "OEBPS/img/그림.png", alt: "그림" } },
              ],
            },
          },
          { title: "2화", doc: { type: "doc", content: [paragraph("둘째")] } },
        ],
        assets: [
          { id: "OEBPS/img/그림.png", mediaType: "image/png", data: Buffer.from(PNG) },
          { id: "OEBPS/img/cover.jpg", mediaType: "image/jpeg", data: Buffer.from(JPEG) },
        ],
        coverId: "OEBPS/img/cover.jpg",
        toc: [
          {
            title: "1부",
            children: [
              { title: "1화", chapter: 0, children: [] },
              { title: "2화", chapter: 1, children: [] },
            ],
          },
        ],
      },
      warnings: [],
      omittedWarnings: 0,
    };
    expect(await epub3()).toEqual(expected);
    expect(await epub2()).toEqual(expected);
  });
});

describe("챕터가 되지 않는 스파인 문서", () => {
  const cover = (body: string, parts: EpubParts = {}) =>
    read({
      chapters: { "cover.xhtml": page(body), "c1.xhtml": page("<p>본문</p>") },
      manifest: item("a.png", "image/png"),
      guide: '<guide><reference type="cover" href="cover.xhtml"/></guide>',
      files: { "OEBPS/a.png": PNG },
      ...parts,
    });

  it("목차 문서는 스파인에 있어도 뺀다", async () => {
    const parsed = await read({
      manifest: NAV_ITEM,
      spine: '<itemref idref="c1.xhtml"/><itemref idref="nav.xhtml" linear="no"/>',
      files: {
        "OEBPS/nav.xhtml": nav(
          '<li><a href="nav.xhtml">목차</a></li><li><a href="c1.xhtml">1화</a></li>',
        ),
      },
    });
    expect(textsOf(parsed)).toEqual(["본문"]);
    expect(parsed.book.toc).toEqual([{ title: "1화", chapter: 0, children: [] }]);
    expect(parsed.warnings).toEqual([]);
  });

  it.each([
    ["img", '<p><img src="a.png" alt="표지 그림"/></p>'],
    [
      "SVG 로 감싼 것",
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><title>표지</title><image xlink:href="a.png"/></svg>',
    ],
  ])("이미지 하나뿐인 표지 페이지는 빼고 이미지를 표지로 쓴다: %s", async (_, body) => {
    const parsed = await cover(body);
    expect(textsOf(parsed)).toEqual(["본문"]);
    expect(parsed.book.coverId).toBe("OEBPS/a.png");
  });

  it.each([
    ["글자가 있다", '<img src="a.png" alt=""/><p>지은이</p>'],
    ["이미지가 둘이다", '<img src="a.png" alt=""/><img src="a.png" alt=""/>'],
    ["이미지가 없다", "<hr/>"],
  ])("표지라고 적혀 있어도 %s 면 챕터로 남긴다", async (_, body) => {
    expect((await cover(body)).book.chapters).toHaveLength(2);
  });

  it("OPF 의 표지와 다른 그림을 보여 주는 표지 페이지는 챕터로 남긴다", async () => {
    const parsed = await cover('<img src="full.png" alt=""/>', {
      manifest:
        item("a.png", "image/png", 'properties="cover-image"') + item("full.png", "image/png"),
      files: { "OEBPS/a.png": PNG, "OEBPS/full.png": PNG },
    });
    expect(parsed.book.coverId).toBe("OEBPS/a.png");
    expect(parsed.book.chapters[0]?.doc.content).toMatchObject([
      { type: "image", attrs: { src: "OEBPS/full.png" } },
    ]);
  });

  it("표지라고 적히지 않은 이미지 쪽은 챕터로 남긴다", async () => {
    const parsed = await cover('<img src="a.png" alt=""/>', { guide: "" });
    expect(parsed.book.chapters).toHaveLength(2);
    expect(parsed.book.coverId).toBeUndefined();
  });

  it("표지라고 적히지 않아도 첫 문서에 OPF 의 표지 이미지만 있으면 표지 페이지다", async () => {
    const type = 'image/png" properties="cover-image';
    const parts = { guide: "", manifest: item("a.png", type) };
    const only = '<img src="a.png" alt=""/>';
    expect(textsOf(await cover(only, parts))).toEqual(["본문"]);
    const chapters = { "c1.xhtml": page("<p>본문</p>"), "last.xhtml": page(only) };
    expect((await cover("", { ...parts, chapters })).book.chapters).toHaveLength(2);
  });

  it("같은 파일을 두 번 적은 스파인은 한 번만 읽는다", async () => {
    const parsed = await read({ spine: '<itemref idref="c1.xhtml"/>'.repeat(3) });
    expect(textsOf(parsed)).toEqual(["본문"]);
  });
});

describe("챕터 제목", () => {
  const titles = async (head: string, body: string, toc = "") => {
    const { book } = await read({
      chapters: { "c1.xhtml": page(body, head) },
      manifest: NCX_ITEM,
      files: { "OEBPS/toc.ncx": ncx(toc) },
    });
    return book.chapters.map(({ title }) => title);
  };
  const heading = "<p>글</p><h2>본문<br/> <b>제목</b></h2>";

  it("목차, title, 첫 제목의 순서로 정하고 없으면 비운다", async () => {
    const title = "<title>머리 제목</title>";
    const toc = point("", "c1.xhtml") + point("목차 제목", "c1.xhtml#x") + point("뒤", "c1.xhtml");
    expect(await titles(title, heading, toc)).toEqual(["목차 제목"]);
    expect(await titles(title, heading)).toEqual(["머리 제목"]);
    expect(await titles("<title/>", heading)).toEqual(["본문 제목"]);
    expect(await titles("<title/>", "<h1/><p>글</p>")).toEqual([""]);
  });
});

describe("암호화", () => {
  const encryption = (...entries: [algorithm: string, uri: string][]) =>
    `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
    ${entries
      .map(
        ([algorithm, uri]) =>
          `<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData>`,
      )
      .join("")}</encryption>`;
  const idpf = "http://www.idpf.org/2008/embedding";
  const adobe = "http://ns.adobe.com/pdf/enc#RC";
  const uuid = "0a1b2c3d-1111-2222-3333-444455556666";
  /** python3: hashlib.sha1(b"urn:uuid:0a1b2c3d-1111-2222-3333-444455556666") */
  const sha1OfIdentifier = "7d25d4c961138acaeaea2d6e6ce52deb17b43e98";

  const font = Buffer.from(
    Array.from({ length: 3000 }, (_, index) =>
      index < 4 ? "wOF2".charCodeAt(index) : index % 251,
    ),
  );
  const mix = (hexKey: string, length: number) => {
    const key = Buffer.from(hexKey, "hex");
    // biome-ignore lint/suspicious/noBitwiseOperators: 난독화가 XOR 다.
    return font.map((byte, index) => (index < length ? byte ^ key[index % key.length]! : byte));
  };
  const withFont = async (data: Uint8Array, xml: string, ids = "") =>
    await read({
      metadata: `<dc:title>책</dc:title>${ids}<dc:identifier id="uid">
        urn:uuid:${uuid} </dc:identifier>`,
      manifest: item("글꼴.woff2", "application/vnd.ms-opentype"),
      files: { "OEBPS/글꼴.woff2": data, "META-INF/encryption.xml": xml },
    });
  const fontPath = "OEBPS/%EA%B8%80%EA%BC%B4.woff2";

  it.each([
    ["IDPF", idpf, mix(sha1OfIdentifier, 1040)],
    ["Adobe", adobe, mix(uuid.replaceAll("-", ""), 1024)],
  ])("%s 난독화를 풀어 원래 바이트를 준다", async (_, algorithm, data) => {
    expect(font.equals(data)).toBe(false);
    const { book, warnings } = await withFont(data, encryption([algorithm, fontPath]));
    expect(book.assets).toEqual([
      { id: "OEBPS/글꼴.woff2", mediaType: "font/woff2", data: expect.anything() },
    ]);
    expect(font.equals(book.assets[0]!.data as Uint8Array)).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("Adobe 열쇠인 UUID 가 고유 식별자가 아니어도 찾는다", async () => {
    const { book } = await parseEpub(
      await epub({
        metadata: `<dc:identifier id="uid">9788900000001</dc:identifier><dc:identifier>${uuid}</dc:identifier>`,
        manifest: item("a.ttf", "font/ttf"),
        files: {
          "OEBPS/a.ttf": mix(uuid.replaceAll("-", ""), 1024),
          "META-INF/encryption.xml": encryption([adobe, "OEBPS/a.ttf"]),
        },
      }),
    );
    expect(font.equals(book.assets[0]!.data as Uint8Array)).toBe(true);
  });

  it("난독화했다고 적었지만 그대로인 폰트는 그대로 준다", async () => {
    const { book } = await withFont(font, encryption([idpf, fontPath]));
    expect(font.equals(book.assets[0]!.data as Uint8Array)).toBe(true);
  });

  it("맞는 열쇠가 없는 폰트는 깨진 채로 주지 않고 경고한다", async () => {
    const parsed = await withFont(mix("00ff", 1040), encryption([idpf, fontPath]));
    expect(parsed.book.assets).toEqual([]);
    expect(parsed.warnings).toEqual([{ code: "asset-skipped", count: 1 }]);
  });

  it.each([
    [
      "다른 알고리즘",
      encryption([idpf, "a"], ["http://www.w3.org/2001/04/xmlenc#aes256-cbc", "b"]),
    ],
    ["알고리즘 없음", '<encryption><EncryptedData Id="a"/></encryption>'],
    ["암호화한 열쇠", "<encryption><EncryptedKey/></encryption>"],
  ])("DRM 은 거절한다: %s", async (_, xml) => {
    expect(await refusal(await epub({ files: { "META-INF/encryption.xml": xml } }))).toBe(
      "EpubError drm-protected",
    );
  });
});

describe("특수 내용", () => {
  const two = { "c1.xhtml": page("<p>하나</p>"), "c2.xhtml": page("<p>둘</p>") };

  it("미디어 오버레이는 챕터마다 알리고 뺀다", async () => {
    const parsed = await read({
      chapters: two,
      chapterItem: 'media-overlay="s"',
      manifest: `${item("s", "application/smil+xml")}${item("s.mp3", "audio/mpeg")}`,
      files: { "OEBPS/s": "<smil/>", "OEBPS/s.mp3": "소리" },
    });
    expect(warningsOf(parsed, "media-overlay-removed")).toEqual([
      { code: "media-overlay-removed", chapter: 0, count: 1 },
      { code: "media-overlay-removed", chapter: 1, count: 1 },
    ]);
    expect(parsed.book.assets).toEqual([]);
    expect(textsOf(parsed)).toEqual(["하나", "둘"]);
  });

  const fixed = '<meta property="rendition:layout">pre-paginated</meta>';

  it.each([
    ["rendition:layout", { metadata: fixed }],
    ["Kindle 의 표기", { metadata: '<meta name="fixed-layout" content="true"/>' }],
    ["모든 스파인 항목", { itemref: 'properties="rendition:layout-pre-paginated"' }],
  ])("책 전체가 고정 레이아웃이면 한 번만 알린다: %s", async (_, parts) => {
    const parsed = await read({ chapters: two, ...parts });
    expect(parsed.warnings).toEqual([{ code: "fixed-layout-removed", count: 1 }]);
    expect(textsOf(parsed)).toEqual(["하나", "둘"]);
  });

  it("일부만 고정 레이아웃이면 그 챕터를 알린다", async () => {
    const first = '<itemref idref="c1.xhtml"/>';
    const { warnings } = await read({
      chapters: two,
      spine: `${first}<itemref idref="c2.xhtml" properties="rendition:layout-pre-paginated"/>`,
    });
    expect(warnings).toEqual([{ code: "fixed-layout-removed", chapter: 1, count: 1 }]);
    const overridden = await read({
      chapters: two,
      metadata: fixed,
      spine: `${first}<itemref idref="c2.xhtml" properties="rendition:layout-reflowable"/>`,
    });
    expect(overridden.warnings).toEqual([{ code: "fixed-layout-removed", chapter: 0, count: 1 }]);
  });

  it("스크립트를 빼고 알린다. scripted 라고만 적은 챕터도 알린다", async () => {
    const parsed = await read({
      chapters: {
        "c1.xhtml": page("<p>하나</p><script>steal()</script><script/>"),
        "c2.xhtml": page("<p>둘</p>"),
      },
      chapterItem: 'properties="scripted"',
      manifest: item("a.js", "text/javascript"),
      files: { "OEBPS/a.js": "steal()" },
    });
    expect(JSON.stringify(parsed.book)).not.toContain("steal");
    expect(parsed.warnings).toMatchObject([
      { code: "script-removed", chapter: 0, count: 2 },
      { code: "script-removed", chapter: 1, count: 1 },
    ]);
  });

  it("매니페스트의 원격 리소스는 책을 거절하고, 본문의 원격 이미지는 뺀다", async () => {
    const remote = item("https://example.com/a.png", "image/png");
    expect(await refusal(await epub({ manifest: remote }))).toBe("OpfError remote-resource");
    expect(await refusal(await epub({ chapterItem: 'properties="remote-resources"' }))).toBe(
      "OpfError remote-resource",
    );
    const parsed = await read({
      chapters: { "c1.xhtml": page('<p>글</p><img src="https://example.com/a.png" alt="대신"/>') },
    });
    expect(JSON.stringify(parsed.book)).not.toContain("example.com");
    expect(textsOf(parsed)).toEqual(["글대신"]);
    expect(parsed.warnings).toMatchObject([{ code: "image-removed", chapter: 0, count: 1 }]);
  });

  it("지원하지 않는 형식과 책에 없는 파일은 건너뛰고, 그것을 쓰는 이미지는 대체 텍스트로 남긴다", async () => {
    const parsed = await read({
      chapters: {
        "c1.xhtml": page('<img src="a.tiff" alt="그림"/><img src="none.png" alt="없음"/>'),
      },
      manifest: [
        item("a.tiff", "image/tiff"),
        item("none.png", "image/png"),
        item("a.pdf", "application/pdf"),
        item("a.css", "text/css"),
        item("a.jpg", "image/jpg"),
      ].join(""),
      files: { "OEBPS/a.tiff": PNG, "OEBPS/a.pdf": "%PDF", "OEBPS/a.css": "", "OEBPS/a.jpg": JPEG },
    });
    expect(textsOf(parsed)).toEqual(["그림없음"]);
    expect(parsed.book.assets).toMatchObject([{ id: "OEBPS/a.jpg", mediaType: "image/jpeg" }]);
    expect(parsed.warnings).toEqual([
      { code: "asset-skipped", count: 3 },
      { code: "image-removed", chapter: 0, path: [0], count: 2 },
    ]);
  });

  it("매니페스트에 틀리게 적은 이미지 형식을 바이트로 바로잡는다", async () => {
    const starts = {
      "a.jpg": "\u0089PNG\r\n\u001A\n",
      "b.png": "\u00FF\u00D8\u00FF",
      "c.png": "RIFF\n\r\0\0WEBPVP8 ",
      "d.svg": "GIF89a",
    };
    const { book } = await read({
      manifest: [
        item("a.jpg", "image/jpeg"),
        item("b.png", "image/png"),
        item("c.png", "image/png"),
        item("d.svg", "image/svg+xml"),
      ].join(""),
      files: Object.fromEntries(
        Object.entries(starts).map(([name, start]) => [
          `OEBPS/${name}`,
          Buffer.from(start, "latin1"),
        ]),
      ),
    });
    expect(book.assets.map(({ id, data: _, ...rest }) => ({ id, ...rest }))).toEqual([
      { id: "OEBPS/a.jpg", mediaType: "image/png" },
      { id: "OEBPS/b.png", mediaType: "image/jpeg" },
      { id: "OEBPS/c.png", mediaType: "image/webp" },
      { id: "OEBPS/d.svg", mediaType: "image/gif" },
    ]);
  });

  it.each([
    "<svg onload='steal()'/>",
    '\uFEFF<?xml version="1.0"?>\n<!-- 그림 --><svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>',
  ])("PNG 라고 적은 SVG 도 정화할 것으로 표시한다: %s", async (svg) => {
    const { book } = await read({
      manifest: item("a.png", "image/png"),
      files: { "OEBPS/a.png": svg },
    });
    expect(book.assets).toMatchObject([{ mediaType: "image/svg+xml", isUnsanitizedSvg: true }]);
  });

  it.each(["", "BM 비트맵", "<html><p>svg</p></html>"])(
    "이미지가 아닌 바이트는 빼고 알린다: 「%s」",
    async (body) => {
      const parsed = await read({
        chapters: { "c1.xhtml": page('<p>글</p><img src="a.png" alt="그림"/>') },
        manifest: item("a.png", "image/png"),
        files: { "OEBPS/a.png": body },
      });
      expect(parsed.book.assets).toEqual([]);
      expect(textsOf(parsed)).toEqual(["글그림"]);
      expect(parsed.warnings.map(({ code }) => code)).toEqual(["asset-skipped", "image-removed"]);
    },
  );

  it("SVG 는 정화하지 않은 것이라고 표시한다", async () => {
    const { book } = await read({
      manifest: item("a.svg", "image/svg+xml") + item("a.png", "image/png"),
      files: { "OEBPS/a.svg": "<svg onload='steal()'/>", "OEBPS/a.png": PNG },
    });
    expect(book.assets.map(({ id, isUnsanitizedSvg }) => [id, isUnsanitizedSvg])).toEqual([
      ["OEBPS/a.svg", true],
      ["OEBPS/a.png", undefined],
    ]);
  });
});

describe("세로쓰기", () => {
  const vertical = "writing-mode: vertical-rl";
  const styled = (css: string, html = "", body = "<p>본문</p>") => ({
    chapters: { "c1.xhtml": page(body, `<style>${css}</style>`, html) },
  });
  const linked = (html: string): EpubParts => ({
    chapters: {
      "c1.xhtml": page("<p>본문</p>", '<link rel="stylesheet" href="css/book.css"/>', html),
    },
    files: {
      "OEBPS/css/book.css": '@charset "utf-8";\n@import "standard.css";\nbody { margin: 0 }',
      "OEBPS/css/standard.css": `@import url(book.css);
        /* } */ .hltr { -epub-writing-mode: horizontal-tb } .vrtl { -epub-${vertical} }`,
    },
  });

  it.each<[string, EpubParts]>([
    ["body", styled(`body { ${vertical}; }`)],
    ["접두사와 html", styled("html{color:red;-webkit-writing-mode:vertical-lr}")],
    ["@media 안의 여러 선택자", styled(`@media all { p, html > body { ${vertical} } }`)],
    ["style 속성", styled("", `style="${vertical}"`)],
    ["뒤의 규칙", styled(`body { writing-mode: horizontal-tb } body { ${vertical} }`)],
    ["@import 한 스타일시트의 클래스", linked('class="vrtl"')],
    ["html 의 클래스로 고른 body", styled(`.vrtl > body { ${vertical} }`, 'class="vrtl"')],
    [
      "더 구체적인 선택자",
      styled(`html.v { ${vertical} } html { writing-mode: horizontal-tb }`, 'class="v"'),
    ],
    ["print 블록 뒤의 규칙", styled(`@media print { p { color: red } } body { ${vertical} }`)],
    [
      "primary-writing-mode",
      { metadata: '<meta name="primary-writing-mode" content="vertical-rl"/>' },
    ],
  ])("거절한다: %s", async (_, parts) => {
    expect(await refusal(await epub(parts))).toBe("EpubError vertical-writing");
  });

  it.each<[string, EpubParts]>([
    ["쓰지 않는 클래스", linked('class="hltr"')],
    ["본문이 아닌 요소", styled(`.title, body p { ${vertical} }`)],
    [
      "주석과 글자 속",
      styled(`/* body { ${vertical} } */ p::after { content: "} body { ${vertical} }" }`),
    ],
    ["고르지 않은 조상의 클래스", styled(`.vrtl body { ${vertical} }`, 'class="hltr"')],
    ["조상이 될 수 없는 요소", styled(`div > body, html body * { ${vertical} }`)],
    [
      "더 구체적인 가로",
      styled(`html.h { writing-mode: horizontal-tb } html { ${vertical} }`, 'class="h"'),
    ],
    ["인쇄용 블록", styled(`@media print { p { color: red } body { ${vertical} } }`)],
    [
      "인쇄용 style",
      {
        chapters: {
          "c1.xhtml": page("<p>본문</p>", `<style media="print">body { ${vertical} }</style>`),
        },
      },
    ],
    [
      "인쇄용 @import",
      {
        ...styled("@import url(v.css) print;"),
        files: { "OEBPS/v.css": `body { ${vertical} }` },
      },
    ],
    ["뒤에서 가로로 바꿈", styled(`html { ${vertical} } body { writing-mode: horizontal-tb }`)],
  ])("가로쓰기 책은 읽는다: %s", async (_, parts) => {
    expect(textsOf(await read(parts))).toEqual(["본문"]);
  });

  it("독자가 골라야 걸리는 스타일시트는 보지 않는다", async () => {
    const link = (mode: string, rel: string) => `<link rel="${rel}" href="${mode}.css"/>`;
    const files = {
      "OEBPS/v.css": `html { ${vertical} }`,
      "OEBPS/h.css": "html { writing-mode: horizontal-tb }",
    };
    const archive = (head: string) =>
      epub({ chapters: { "c1.xhtml": page("<p>본문</p>", head) }, files });
    const alternate = "alternate stylesheet";
    expect(await refusal(await archive(link("v", "stylesheet") + link("h", alternate)))).toBe(
      "EpubError vertical-writing",
    );
    expect(
      await refusal(await archive(link("h", "stylesheet") + link("v", alternate))),
    ).toBeUndefined();
  });

  it("오른쪽에서 왼쪽으로 넘기는 것만으로는 거절하지 않고 알린다", async () => {
    const parsed = await read({ spineAttributes: 'page-progression-direction="rtl"' });
    expect(parsed.warnings).toEqual([{ code: "page-direction-removed", count: 1 }]);
  });
});

describe("스타일시트의 정렬과 첨자", () => {
  const styledDoc = async (css: string, body: string, head = "") => {
    const { book } = await read({
      chapters: {
        "c1.xhtml": page(body, `<link rel="stylesheet" href="a.css"/>${head}`),
      },
      files: { "OEBPS/a.css": css },
    });
    return JSON.parse(JSON.stringify(book.chapters[0]?.doc)).content;
  };
  const line = (align?: string) => ({
    type: "paragraph",
    ...(align && { attrs: { align } }),
    content: [{ type: "text", text: "가" }],
  });

  it.each<[string, string, string, string | undefined]>([
    ["클래스", ".c { color: red; text-align: center }", '<p class="a c">가</p>', "center"],
    ["요소와 클래스", "p.c, h1 { text-align: RIGHT !important }", '<p class="c">가</p>', "right"],
    ["요소", "div { text-align: center }", "<div><p>가</p></div>", "center"],
    ["구체적인 것", "p.c{text-align:center} .c{text-align:right}", '<p class="c">가</p>', "center"],
    ["뒤의 것", ".c{text-align:center} .d{text-align:right}", '<p class="d c">가</p>', "right"],
    ["@media", "@media screen { .c { text-align: center } }", '<p class="c">가</p>', "center"],
    ["우리 클래스의 왼쪽", ".align-left{text-align:left}", '<p class="align-left">가</p>', "left"],
    ["본문의 양쪽", "body, p { text-align: justify }", "<p>가</p>", undefined],
    [
      "되돌린 왼쪽",
      ".c{text-align:center} p{text-align:left}",
      '<div class="c"><p>가</p></div>',
      undefined,
    ],
    ["인쇄용", "@media print { p { text-align: center } }", "<p>가</p>", undefined],
    ["조상이 필요한 선택자", "div p, p:first-child { text-align: center }", "<p>가</p>", undefined],
    ["다른 속성", "p { text-align-last: center; x-text-align: center }", "<p>가</p>", undefined],
  ])("%s", async (_, css, body, align) => {
    expect(await styledDoc(css, body)).toEqual([line(align)]);
  });

  it("vertical-align 을 첨자로 읽고 각주의 참조 표시에는 남기지 않는다", async () => {
    const content = await styledDoc(
      ".up { vertical-align: super } .down { vertical-align: sub }",
      `<p><span class="up">가</span><span class="down">나</span><span class="up"><a href="#n">1</a></span></p>
       <aside epub:type="footnote" id="n">다</aside>`,
    );
    expect(content[0].content).toEqual([
      { type: "text", marks: [{ type: "superscript" }], text: "가" },
      { type: "text", marks: [{ type: "subscript" }], text: "나" },
      { type: "text", marks: [{ type: "footnote", attrs: { id: "n" } }], text: "1" },
    ]);
  });

  it("챕터의 style 요소가 앞에 건 스타일시트를 이긴다", async () => {
    const style = "<style>.c { text-align: right }</style>";
    expect(await styledDoc(".c { text-align: center }", '<p class="c">가</p>', style)).toEqual([
      line("right"),
    ]);
  });
});

describe("챕터 하나의 실패", () => {
  it.each<[BookWarningCode, string, string]>([
    ["chapter-broken", "깨진 XML", "<html><p>비밀원고</html>"],
    ["chapter-too-large", "25만 자가 넘는 글", page(`<p>${"가".repeat(250_001)}</p>`)],
    ["chapter-too-large", "3 MB 가 넘는 파일", page(`<p>비밀원고</p><!--${incompressible}-->`)],
  ])("%s: %s 은 빈 챕터로 두고 나머지를 읽는다", async (code, _, broken) => {
    const parsed = await read({
      chapters: {
        "c1.xhtml": page("<p>하나</p>"),
        "c2.xhtml": broken,
        "c3.xhtml": page("<p>셋</p>"),
      },
      manifest: NCX_ITEM,
      files: { "OEBPS/toc.ncx": ncx(point("2화", "c2.xhtml") + point("3화", "c3.xhtml")) },
    });
    expect(parsed.book.chapters[1]).toEqual({
      title: "2화",
      doc: { type: "doc", content: [{ type: "paragraph" }] },
    });
    expect(textsOf(parsed)).toEqual(["하나", "", "셋"]);
    expect(parsed.book.toc?.map(({ chapter }) => chapter)).toEqual([1, 2]);
    expect(parsed.warnings).toEqual([{ code, chapter: 1, count: 1 }]);
    for (const chapter of parsed.book.chapters) {
      expect(() => validateShape(chapter.doc)).not.toThrow();
    }
  });

  it("책에 없는 문서와 스파인에 없는 문서는 챕터로 만들지 않고 알린다", async () => {
    const parsed = await read({
      manifest:
        item("none.xhtml", "application/xhtml+xml") + item("x.xhtml", "application/xhtml+xml"),
      spine: '<itemref idref="none.xhtml"/><itemref idref="unknown"/><itemref idref="c1.xhtml"/>',
      files: { "OEBPS/x.xhtml": page("<p>읽는 순서 없음</p>") },
    });
    expect(textsOf(parsed)).toEqual(["본문"]);
    expect(parsed.warnings).toEqual([
      { code: "document-skipped", count: 1 },
      { code: "chapter-missing", count: 2 },
    ]);
  });

  it("본문을 모두 더해 100 MB 가 넘으면 책을 거절한다", { timeout: 60_000 }, async () => {
    // 챕터 하나가 약 0.9 MB 다.
    const text = randomBytes(120_000).toString("hex");
    const body = page(`<p>${text}</p>${"<p/>".repeat(30_000)}`);
    const names = Array.from({ length: 125 }, (_, index) => `${index}.xhtml`);
    const chapters = Object.fromEntries(names.map((name) => [name, body]));
    expect(await refusal(await epub({ chapters }))).toBe("EpubError text-too-large");
  });

  it("읽은 챕터가 하나도 없으면 책을 거절한다", async () => {
    expect(await refusal(await epub({ chapters: { "c1.xhtml": "<html" } }))).toBe(
      "EpubError no-chapters",
    );
    expect(await refusal(await epub({ chapters: {} }))).toBe("EpubError no-chapters");
    const tooLong = page(`<p>${randomBytes(130_000).toString("hex")}</p>`);
    expect(await refusal(await epub({ chapters: { "c1.xhtml": tooLong } }))).toBe(
      "EpubError chapters-too-large",
    );
  });
});

describe("경고", () => {
  const secret = "비밀원고";

  it("코드와 자리만 있고 원고 글자가 없다", async () => {
    const parsed = await read({
      chapters: {
        [`${secret}.xhtml`]: page(
          `<p>글</p><table title="${secret}"><tr><td>${secret}</td></tr></table><a href="${secret}.html">${secret}</a><${secret}/>`,
        ),
        "c2.xhtml": `<${secret}`,
      },
      manifest: NCX_ITEM + item(`${secret}.pdf`, "application/pdf"),
      files: { "OEBPS/toc.ncx": ncx(point(secret, `${secret}.html`)) },
    });
    expect(parsed.warnings).toEqual([
      { code: "chapter-broken", chapter: 1, count: 1 },
      { code: "asset-skipped", count: 1 },
      { code: "toc-unusable", count: 1 },
      { code: "toc-link-broken", count: 1 },
      { code: "table-lowered", chapter: 0, path: [1], count: 1 },
      { code: "link-removed", chapter: 0, path: [2], count: 1 },
      { code: "structure-lowered", chapter: 0, path: [2], count: 1 },
    ] satisfies BookWarning[]);
    expect(parsed.book.toc).toBeUndefined();
  });

  it("500건까지 주고 나머지는 센다. 원고를 잃은 경고가 먼저다", async () => {
    const chapters = Object.fromEntries(
      Array.from({ length: 501 }, (_, index) => [
        `${index}.xhtml`,
        page("<table><tr><td>글</td></tr></table>"),
      ]),
    );
    const parsed = await read({ chapters: { ...chapters, "last.xhtml": "<html" } });
    expect(parsed.warnings).toHaveLength(500);
    expect(parsed.warnings[0]).toEqual({ code: "chapter-broken", chapter: 501, count: 1 });
    expect(parsed.omittedWarnings).toBe(2);
  });

  it("오류에 원고와 경로를 담지 않는다", async () => {
    const archives = [
      await epub({ files: { "META-INF/container.xml": CONTAINER.replace("content", secret) } }),
      await epub({ files: { "META-INF/encryption.xml": `<${secret}` } }),
      await epub({
        files: { "META-INF/encryption.xml": `<e><EncryptedData Id="${secret}"/></e>` },
      }),
      await epub({ chapters: { [`${secret}.xhtml`]: `<${secret}` } }),
    ];
    const errors = await Promise.all(
      archives.map((archive) =>
        parseEpub(archive).then(
          () => expect.unreachable(),
          (error: Error) => `${error.stack} ${String(error.cause)}`,
        ),
      ),
    );
    expect(errors.join("\n")).not.toContain(secret);
  });
});

it("언어 태그를 고치고, 없거나 태그가 아니면 und 로 두고 알린다", async () => {
  const languageOf = async (text: string) => {
    const { book, warnings } = await read({ metadata: `<dc:language>${text}</dc:language>` });
    return [book.language, warnings.map(({ code }) => code)];
  };
  expect(await languageOf("ko_KR")).toEqual(["ko-KR", []]);
  expect(await languageOf("한국어")).toEqual(["und", ["language-unknown"]]);
  expect(await languageOf("")).toEqual(["und", ["language-unknown"]]);
});

describe("buildEpub 이 만든 책", () => {
  const roundTrip = async (book: Book) => await parseEpub(await buffer(buildEpub(book, OPTIONS)));

  it("다시 읽어도 챕터, 표지, 목차가 같다", async () => {
    const toc = [
      { title: "1부", children: [{ title: "1화", chapter: 0, children: [] }] },
      { title: "2화", chapter: 1, children: [{ title: "3화", chapter: 2, children: [] }] },
    ];
    const book = bookOf({ assets: [png("표지"), png("그림")], coverId: "표지", toc });
    book.chapters[1] = { title: "2화", doc: doc(image("그림")) };
    const once = await roundTrip(book);
    expect(once.warnings).toEqual([]);
    expect(once.book.chapters.map(({ title }) => title)).toEqual(["1화", "2화", "3화"]);
    expect(once.book.toc).toEqual(toc);
    expect(once.book.coverId).toBe(once.book.assets[0]?.id);
    expect(once.book.chapters[1]?.doc.content[0]).toMatchObject({
      attrs: { src: once.book.assets[1]?.id },
    });
    expect(await roundTrip(once.book)).toEqual(once);
  });

  it("정렬과 첨자가 그대로 돌아온다", async () => {
    const { book, warnings } = await roundTrip(
      bookOf({ chapters: [{ title: "1화", doc: doc(...STYLED) }] }),
    );
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
    expect(plain(book.chapters[0]?.doc)).toEqual(plain(normalize(doc(...STYLED))));
    expect(warnings).toEqual([]);
  });

  it("제목 없는 챕터는 본문에 제목이 있어도 제목이 없는 채로 돌아온다", async () => {
    const heading: Block = {
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: "장" }],
    };
    const book = bookOf({ chapters: [{ title: "", doc: doc(heading) }] });
    const { book: again } = await roundTrip(book);
    expect(again.chapters.map(({ title }) => title)).toEqual([""]);
    expect(again.toc).toEqual([{ title: "", chapter: 0, children: [] }]);
  });

  it("이미지 자리에 폰트를 적은 책도 읽은 뒤 내보낼 수 있다", async () => {
    const parsed = await read({
      chapters: { "c1.xhtml": page('<p>글</p><img src="a.woff2" alt="그림"/>') },
      metadata: "<dc:title>책</dc:title>",
      manifest: item("a.woff2", "font/woff2") + item("a.ttf", "font/ttf"),
      files: { "OEBPS/a.woff2": "wOF2", "OEBPS/a.ttf": "\0\u{1}\0\0" },
    });
    expect(parsed.book.assets.map(({ id }) => id)).toEqual(["OEBPS/a.woff2"]);
    expect(textsOf(await roundTrip(parsed.book))).toEqual(["글그림"]);
  });
});

describe("거절", () => {
  const bomb =
    '<!DOCTYPE package [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><package>&b;</package>';
  const xxe = '<!DOCTYPE package [<!ENTITY x SYSTEM "file:///etc/passwd">]><package>&x;</package>';
  const mimetype = { name: "mimetype", body: stored(bytes("application/epub+zip")) };

  it.each<[string, string, () => Uint8Array | Promise<Uint8Array>]>([
    [
      "ZipError too-compressed",
      "ZIP 폭탄",
      () => rawZip([mimetype, { name: "a", body: deflated(Buffer.alloc(50_000_000)) }]),
    ],
    [
      "ZipError unsafe-path",
      "경로 탈출",
      () => rawZip([mimetype, { name: "../../etc/passwd", body: stored(bytes("a")) }]),
    ],
    [
      "ZipError unsafe-path",
      "container 의 경로 탈출",
      () => epub({ files: { "META-INF/container.xml": CONTAINER.replace("OEBPS", "../..") } }),
    ],
    ["XmlError doctype", "XXE OPF", () => epub({ files: { "OEBPS/content.opf": xxe } })],
    [
      "XmlError doctype",
      "billion laughs OPF",
      () => epub({ files: { "OEBPS/content.opf": bomb } }),
    ],
    ["XmlError doctype", "XXE container", () => epub({ files: { "META-INF/container.xml": xxe } })],
    ["XmlError malformed", "깨진 OPF", () => epub({ files: { "OEBPS/content.opf": "<package" } })],
    [
      "EpubError document-too-large",
      "3 MB 가 넘는 OPF",
      () => epub({ files: { "OEBPS/content.opf": `${incompressible}.` } }),
    ],
    ["EpubError bad-container", "container 없음", () => zip({ a: "a" })],
    [
      "EpubError bad-container",
      "빈 container",
      () => epub({ files: { "META-INF/container.xml": "<container/>" } }),
    ],
    [
      "EpubError bad-container",
      "없는 OPF",
      () => epub({ files: { "META-INF/container.xml": CONTAINER.replace("content", "none") } }),
    ],
    [
      "EpubError not-epub",
      "mimetype 없음",
      () => rawZip([{ name: "a", body: stored(bytes("a")) }]),
    ],
    [
      "EpubError not-epub",
      "다른 mimetype",
      () => rawZip([{ name: "mimetype", body: stored(bytes("application/zip")) }]),
    ],
  ])("%s: %s", async (expected, _, build) => {
    expect(await refusal(await build())).toBe(expected);
  });
});

describe("인코딩과 이름", () => {
  const korean = page("<p>가나다</p>");
  const eucKrDeclared = '<?xml version="1.0" encoding="euc-kr"?>';
  /** "가나다" 를 EUC-KR 로 적은 바이트. */
  const eucKr = (declared: string) => {
    const [before, after] = page("<p>|</p>").split("|") as [string, string];
    const text = [0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9];
    return Buffer.concat([bytes(declared + before), Buffer.from(text), bytes(after)]);
  };

  it.each<[string, string | Uint8Array]>([
    ["EUC-KR 이라고 적은 UTF-8", eucKrDeclared + korean],
    ["모르는 인코딩이라고 적은 UTF-8", `<?xml version="1.0" encoding="x-none"?>${korean}`],
    ["진짜 EUC-KR", eucKr(eucKrDeclared)],
    ["CP949 라고 적은 EUC-KR", eucKr("<?xml version='1.0' encoding='cp949'?>")],
    ["UTF-8 BOM", `\u{FEFF}<?xml version="1.0"?>${korean}`],
    ["UTF-16", Buffer.from(`\u{FEFF}<?xml version="1.0" encoding="utf-16"?>${korean}`, "utf16le")],
    ["BOM 없는 빅엔디언 UTF-16", Buffer.from(korean, "utf16le").swap16()],
  ])("%s 챕터를 읽는다", async (_, source) => {
    const parsed = await read({ chapters: { "c1.xhtml": source } });
    expect(textsOf(parsed)).toEqual(["가나다"]);
    expect(parsed.warnings).toEqual([]);
  });

  it("OPF 와 목차도 BOM 과 틀린 선언을 받아들인다", async () => {
    const parsed = await read({
      manifest: NCX_ITEM,
      files: { "OEBPS/toc.ncx": `\u{FEFF}${eucKrDeclared}${ncx(point("1화", "c1.xhtml"))}` },
    });
    expect(parsed.book.chapters[0]?.title).toBe("1화");
  });

  it.each([
    [
      "UTF-8",
      Buffer.concat([
        bytes(korean.split("다")[0]!),
        Buffer.from([0xeb]),
        bytes("</p></body></html>"),
      ]),
      "가나\u{FFFD}",
    ],
    [
      "EUC-KR",
      Buffer.concat([
        eucKr(eucKrDeclared).subarray(0, -18),
        Buffer.from([0xff]),
        bytes("</p></body></html>"),
      ]),
      "가나다\u{FFFD}",
    ],
  ])("깨진 바이트가 있는 %s 는 나머지를 살리고 알린다", async (_, source, text) => {
    const parsed = await read({ chapters: { "c1.xhtml": source } });
    expect(textsOf(parsed)).toEqual([text]);
    expect(parsed.warnings).toEqual([{ code: "text-damaged", chapter: 0, count: 1 }]);
  });

  it.each(["iso-8859-1", "windows-1252", "us-ascii"])(
    "%s 라고 적은 UTF-8 은 바이트가 깨져 있어도 UTF-8 로 읽는다",
    async (encoding) => {
      const [before, after] =
        `<?xml version="1.0" encoding="${encoding}"?>${page("<p>가나다라|마</p>")}`.split("|") as [
          string,
          string,
        ];
      const source = Buffer.concat([bytes(before), Buffer.from([0xeb]), bytes(after)]);
      const parsed = await read({ chapters: { "c1.xhtml": source } });
      expect(textsOf(parsed)).toEqual(["가나다라\u{FFFD}마"]);
      expect(parsed.warnings).toEqual([{ code: "text-damaged", chapter: 0, count: 1 }]);
    },
  );

  it("진짜 iso-8859-1 은 선언대로 읽는다", async () => {
    const source = `<?xml version="1.0" encoding="iso-8859-1"?>${page("<p>café à la carte</p>")}`;
    const parsed = await read({ chapters: { "c1.xhtml": Buffer.from(source, "latin1") } });
    expect(textsOf(parsed)).toEqual(["café à la carte"]);
    expect(parsed.warnings).toEqual([]);
  });

  it("CR, LF, CRLF 를 섞은 파일을 같게 읽는다", async () => {
    const lines = (separator: string) =>
      read({
        chapters: {
          "c1.xhtml": page(["", "<p>가", "나</p>", "<pre>다", "라</pre>", ""].join(separator)),
        },
      });
    const [lf, crlf, cr] = await Promise.all([lines("\n"), lines("\r\n"), lines("\r")]);
    expect(crlf).toEqual(lf);
    expect(cr).toEqual(lf);
  });

  it("ZIP 의 이름은 NFD, 가리키는 쪽은 NFC 여도 찾는다", async () => {
    const nfd = (text: string) => text.normalize("NFD");
    const parsed = await read({
      chapters: {},
      manifest:
        item("일화.xhtml", "application/xhtml+xml") + item("그림.png", "image/png") + NCX_ITEM,
      spine: '<itemref idref="일화.xhtml"/>',
      files: {
        [nfd("OEBPS/일화.xhtml")]: page('<p>글</p><img src="그림.png" alt=""/>'),
        [nfd("OEBPS/그림.png")]: PNG,
        "OEBPS/toc.ncx": ncx(point("1화", "일화.xhtml")),
      },
    });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.book.chapters[0]?.title).toBe("1화");
    const [asset] = parsed.book.assets;
    expect(asset?.id).toBe(nfd("OEBPS/그림.png"));
    expect(parsed.book.chapters[0]?.doc.content[1]).toMatchObject({ attrs: { src: asset?.id } });
  });

  it("같은 낱말을 되풀이한 짧은 챕터가 있어도 책을 읽는다", async () => {
    const text = "하하하 ".repeat(5000);
    const body = bytes(page(`<p>${text}</p>`));
    expect(body.length / deflateRawSync(body).length).toBeGreaterThan(100);
    expect(textsOf(await read({ chapters: { "c1.xhtml": body } }))).toEqual([text.trim()]);
  });
});

/** `run` 이 이 스레드에서 쓴 CPU 시간(ms). */
async function cpuTimeOf(run: () => Promise<unknown>): Promise<number> {
  const before = process.threadCpuUsage();
  await run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}

describe("크기를 두 배로 늘리면 제곱으로 느려지는 입력", () => {
  const count = 200_000;

  it.each<[string, EpubParts]>([
    [
      "괄호 없는 스타일시트",
      { files: { "OEBPS/a.css": "a ;".repeat(count) + "a".repeat(count) + " ".repeat(count) } },
    ],
    [
      "닫지 않은 따옴표와 주석",
      { files: { "OEBPS/a.css": '\\"'.repeat(count) + "/*".repeat(count) } },
    ],
    ["되풀이한 @import", { files: { "OEBPS/a.css": '@import "a.css";'.repeat(count) } }],
    [
      "규칙이 많은 스타일시트",
      { files: { "OEBPS/a.css": ".a.b{writing-mode:vertical-rl}".repeat(count / 2) } },
    ],
    [
      "정렬 규칙이 많은 스타일시트",
      {
        chapters: {
          "c1.xhtml": page(
            '<p class="a b">가</p>'.repeat(count / 100),
            '<link rel="stylesheet" href="a.css"/>',
          ),
        },
        files: { "OEBPS/a.css": ".a,p.b{text-align:center}".repeat(count / 2) },
      },
    ],
    ["되풀이한 스파인", { spine: '<itemref idref="c1.xhtml"/>'.repeat(count / 2) }],
    [
      "같은 폰트를 되풀이한 매니페스트",
      { manifest: item("a.ttf", "font/ttf").repeat(count / 10), files: { "OEBPS/a.ttf": PNG } },
    ],
    [
      "식별자와 암호화 항목이 많은 책",
      {
        metadata: "<dc:identifier>0a1b2c3d111122223333444455556666</dc:identifier>".repeat(
          count / 10,
        ),
        files: {
          "META-INF/encryption.xml": `<e>${'<EncryptedData><EncryptionMethod Algorithm="http://ns.adobe.com/pdf/enc#RC"/><CipherReference URI="OEBPS/c1.xhtml"/></EncryptedData>'.repeat(count / 20)}</e>`,
        },
      },
    ],
  ])("%s 도 금방 읽는다", async (_, parts) => {
    // 압축되지 않는 글을 붙여 압축률 상한에 걸리지 않게 한다.
    const filler = incompressible.slice(0, 200_000);
    const files = Object.fromEntries(
      Object.entries(parts.files ?? {}).map(([path, text]) => [
        path,
        typeof text === "string"
          ? text + (path.endsWith(".css") ? `/*${filler}*/` : `<!--${filler}-->`)
          : text,
      ]),
    );
    const archive = await epub({
      chapters: {
        "c1.xhtml": page("<p>본문</p>", '<link rel="stylesheet" href="a.css"/>'),
        "c2.xhtml": page("<p>본문</p>", '<link rel="stylesheet" href="a.css"/>'),
      },
      ...parts,
      metadata: `${parts.metadata ?? ""}<!--${filler}-->`,
      files,
    });
    expect(await cpuTimeOf(() => parseEpub(archive))).toBeLessThan(3000);
  });

  it("긴 선택자와 주소가 든 스타일시트를 챕터마다 걸어도 금방 읽는다", async () => {
    const sheets = Array.from({ length: 50 }, (_, index) => `${index}.css`);
    const css = `@import "${"a".repeat(250_000)}";body${".a".repeat(125_000)}.b{writing-mode:vertical-rl}/*${incompressible.slice(0, 20_000)}*/`;
    const head = sheets.map((name) => `<link rel="stylesheet" href="${name}"/>`).join("");
    const chapters = Object.fromEntries(
      Array.from({ length: 300 }, (_, index) => [
        `${index}.xhtml`,
        page("<p>본문</p>", head).replace("<body>", '<body class="a">'),
      ]),
    );
    const archive = await epub({
      chapters,
      files: Object.fromEntries(sheets.map((name) => [`OEBPS/${name}`, css])),
    });
    expect(await cpuTimeOf(() => parseEpub(archive))).toBeLessThan(3000);
  });

  it("폰트 하나를 NFC 와 NFD 로 다르게 적은 매니페스트가 폰트를 거듭 복사하지 않는다", async () => {
    const identifier = "urn:uuid:0a1b2c3d-1111-2222-3333-444455556666";
    const names = Array.from({ length: 64 }, (_, bits) =>
      Array.from("가나다라마바", (letter, index) =>
        Math.floor(bits / 2 ** index) % 2 === 0 ? letter : letter.normalize("NFD"),
      ).join(""),
    );
    const key = Buffer.from(identifier.slice("urn:uuid:".length).replaceAll("-", ""), "hex");
    const font = Buffer.from(randomBytes(1_000_000));
    font.write("wOF2", "latin1");
    for (let index = 0; index < 1024; index += 1) {
      // biome-ignore lint/suspicious/noBitwiseOperators: 난독화가 XOR 다.
      font[index] = (font[index] ?? 0) ^ (key[index % key.length] ?? 0);
    }
    const archive = await epub({
      metadata: `<dc:title>책</dc:title><dc:identifier id="uid">${identifier}</dc:identifier>`,
      manifest: names.map((name) => item(name, "font/woff2")).join(""),
      files: {
        "OEBPS/가나다라마바": font,
        "META-INF/encryption.xml": `<e><EncryptedData><EncryptionMethod Algorithm="http://ns.adobe.com/pdf/enc#RC"/><CipherReference URI="${encodeURI("OEBPS/가나다라마바")}"/></EncryptedData></e>`,
      },
    });
    const before = process.memoryUsage().arrayBuffers;
    const parsed = await parseEpub(archive);
    expect(parsed.book.assets).toHaveLength(1);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(20_000_000);
  });
});
