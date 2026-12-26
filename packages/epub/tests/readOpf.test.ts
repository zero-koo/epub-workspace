import process from "node:process";
import { XmlError } from "@epub/xml";
import { describe, expect, it } from "vitest";
import { OpfError, type OpfErrorCode, readOpf } from "../src/index.js";

const PATH = "OEBPS/content.opf";
const CHAPTER = '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>';

interface Parts {
  metadata?: string;
  manifest?: string;
  spine?: string;
}

const opf = ({ metadata = "", manifest = "", spine = '<itemref idref="c1"/>' }: Parts) =>
  `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    ${metadata}
  </metadata>
  <manifest>${CHAPTER}${manifest}</manifest>
  <spine>${spine}</spine>
</package>`;

const read = (parts: Parts) => readOpf(opf(parts), PATH);

function refusal(source: string): OpfErrorCode | undefined {
  try {
    readOpf(source, PATH);
  } catch (error) {
    if (error instanceof OpfError) {
      return error.code;
    }
    throw error;
  }
}

const COVER = '<item id="cover-img" href="img/%ED%91%9C%EC%A7%80.jpg" media-type="image/jpeg"/>';

describe("EPUB 2", () => {
  const book = readOpf(
    `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>긴 제목은
      두 줄이다</dc:title>
    <dc:creator opf:role="ill">그린이</dc:creator>
    <dc:creator opf:role="aut" opf:file-as="지은이">지은이</dc:creator>
    <dc:creator>둘째 지은이</dc:creator>
    <dc:contributor opf:role="trl">옮긴이</dc:contributor>
    <dc:identifier id="uid" opf:scheme="UUID">0a1b</dc:identifier>
    <dc:identifier opf:scheme="ISBN">978-89-000-0000-1</dc:identifier>
    <dc:language>ko</dc:language>
    <dc:publisher>출판사</dc:publisher>
    <dc:description>첫 줄
둘째 줄</dc:description>
    <dc:subject>무협</dc:subject>
    <dc:subject/>
    <dc:subject>역사</dc:subject>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${COVER}
    ${CHAPTER}
  </manifest>
  <spine toc="ncx"><itemref idref="c1"/></spine>
</package>`,
    PATH,
  );

  it("EPUB 3 의 뜻으로 읽는다", () => {
    expect(book).toEqual({
      title: "긴 제목은 두 줄이다",
      language: "ko",
      uniqueIdentifier: "0a1b",
      identifiers: ["0a1b", "978-89-000-0000-1"],
      omittedSpineItems: 0,
      fixedLayout: [],
      mediaOverlays: [],
      scripted: [],
      isRightToLeft: false,
      isVertical: false,
      metadata: {
        author: "지은이",
        publisher: "출판사",
        isbn: "978-89-000-0000-1",
        description: "첫 줄\n둘째 줄",
        subjects: ["무협", "역사"],
        contributors: [
          { name: "그린이", role: "ill" },
          { name: "둘째 지은이", role: "aut" },
          { name: "옮긴이", role: "trl" },
        ],
      },
      manifest: [
        { path: "OEBPS/toc.ncx", mediaType: "application/x-dtbncx+xml" },
        { path: "OEBPS/img/표지.jpg", mediaType: "image/jpeg" },
        { path: "OEBPS/c1.xhtml", mediaType: "application/xhtml+xml" },
      ],
      spine: ["OEBPS/c1.xhtml"],
      coverPath: "OEBPS/img/표지.jpg",
      toc: { format: "ncx", path: "OEBPS/toc.ncx" },
    });
  });

  it("dc-metadata 로 한 겹 더 싼 것도 읽는다", () => {
    const { title, coverPath } = read({
      metadata: `<dc-metadata><dc:title>옛 책</dc:title></dc-metadata>
        <x-metadata><meta name="cover" content="cover-img"/></x-metadata>`,
      manifest: COVER,
    });
    expect({ title, coverPath }).toEqual({ title: "옛 책", coverPath: "OEBPS/img/표지.jpg" });
  });

  it("cover 가 표지 쪽을 가리키면 표지로 보지 않는다", () => {
    expect(read({ metadata: '<meta name="cover" content="c1"/>' }).coverPath).toBeUndefined();
  });

  it("spine 에 toc 가 없어도 NCX 를 찾는다", () => {
    const ncx = '<item id="n" href="n.ncx" media-type="application/x-dtbncx+xml"/>';
    expect(read({ manifest: ncx }).toc).toEqual({ format: "ncx", path: "OEBPS/n.ncx" });
  });
});

describe("EPUB 3", () => {
  it("refines 로 꾸민 역할, 제목의 종류, 식별자의 종류를 읽는다", () => {
    const { title, metadata } = read({
      metadata: `
        <dc:title id="t1">부제</dc:title>
        <meta refines="#t1" property="title-type">subtitle</meta>
        <dc:title id="t2">제목</dc:title>
        <meta refines="#t2" property="title-type">main</meta>
        <dc:creator id="p1">그린이</dc:creator>
        <dc:creator id="p2">지은이</dc:creator>
        <dc:contributor id="p3">옮긴이</dc:contributor>
        <meta refines="#p3" property="file-as">옮긴이</meta>
        <meta refines="#p3" property="role" scheme="marc:relators"> trl </meta>
        <meta refines="#p2" property="role" scheme="marc:relators">aut</meta>
        <meta refines="#p1" property="role" scheme="marc:relators">ill</meta>
        <dc:identifier id="i1">1234</dc:identifier>
        <meta refines="#i1" property="identifier-type" scheme="onix:codelist5">01</meta>
        <dc:identifier id="i2">9788900000001</dc:identifier>
        <meta refines="#i2" property="identifier-type" scheme="onix:codelist5">15</meta>`,
    });
    expect(title).toBe("제목");
    expect(metadata).toEqual({
      author: "지은이",
      isbn: "9788900000001",
      subjects: [],
      contributors: [
        { name: "그린이", role: "ill" },
        { name: "옮긴이", role: "trl" },
      ],
    });
  });

  it.each(["URN:ISBN:9788900000001", "ISBN 9788900000001", "isbn: 9788900000001"])(
    "%s 의 번호만 준다",
    (text) => {
      const metadata = `<dc:identifier>${text}</dc:identifier>`;
      expect(read({ metadata }).metadata.isbn).toBe("9788900000001");
    },
  );

  it("cover-image 와 nav 를 먼저 본다", () => {
    const { coverPath, toc } = read({
      metadata: '<meta name="cover" content="cover-img"/>',
      manifest: `${COVER}
        <item id="new" href="new.png" media-type="image/png" properties="cover-image"/>
        <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="scripted nav"/>`,
    });
    expect(coverPath).toBe("OEBPS/new.png");
    expect(toc).toEqual({ format: "nav", path: "OEBPS/nav.xhtml" });
  });
});

it("메타데이터가 비어도 읽는다", () => {
  const { title, language, metadata, toc } = read({});
  expect({ title, language, metadata, toc }).toEqual({
    metadata: { subjects: [], contributors: [] },
  });
});

it("매니페스트에 없는 스파인 항목은 빼고 센다", () => {
  const { spine, omittedSpineItems } = read({
    spine: '<itemref idref="none"/><itemref idref="c1"/>',
  });
  expect({ spine, omittedSpineItems }).toEqual({ spine: ["OEBPS/c1.xhtml"], omittedSpineItems: 1 });
});

describe("거절", () => {
  const item = (href: string, properties = "") =>
    opf({ manifest: `<item id="x" href="${href}" media-type="image/png" ${properties}/>` });

  it.each([
    ["remote-resource", "외부 주소", item("https://example.com/a.png")],
    ["remote-resource", "스킴 없는 외부 주소", item("//example.com/a.png")],
    ["remote-resource", "remote-resources", item("a.png", 'properties="svg remote-resources"')],
    ["unsafe-path", "아카이브 밖", item("../../a.png")],
    ["unsafe-path", "인코딩한 아카이브 밖", item("%2e%2e/%2e%2e/a.png")],
    ["unsafe-path", "절대 경로", item("/etc/passwd")],
    ["malformed", "href 가 없는 항목", opf({ manifest: '<item id="x" media-type="a/b"/>' })],
    ["malformed", "다른 문서", '<html xmlns="http://www.w3.org/1999/xhtml"/>'],
    ["malformed", "빈 패키지", '<package xmlns="http://www.idpf.org/2007/opf"/>'],
  ])("%s: %s", (code, _, source) => {
    expect(refusal(source)).toBe(code);
  });

  it("XML 이 아니거나 내부 서브셋이 있으면 XmlError 다", () => {
    expect(() => readOpf("<package", PATH)).toThrow(XmlError);
    expect(() => readOpf(`<!DOCTYPE p [<!ENTITY a "b">]>${opf({})}`, PATH)).toThrow(XmlError);
  });

  it("오류에 경로와 메타데이터를 담지 않는다", () => {
    expect(() => readOpf(item("https://example.com/비밀.png"), PATH)).toThrow(
      /^OPF: remote-resource$/u,
    );
  });
});

/** `run` 이 이 스레드에서 쓴 CPU 시간(ms). 벽시계로 재면 CI 에서 함께 도는 다른 패키지의 테스트만큼 늘어난다. */
function cpuTimeOf(run: () => void): number {
  const before = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}

it("공백이 길게 이어진 값도 금방 읽는다", () => {
  const spaces = " ".repeat(1_000_000);
  const metadata = `<dc:title>가${spaces}나${spaces}\n${spaces}다</dc:title>`;
  const spent = cpuTimeOf(() => expect(read({ metadata }).title).toHaveLength(spaces.length + 4));
  expect(spent).toBeLessThan(2000);
});

it("같은 id 와 refines 를 되풀이한 입력도 금방 읽는다", () => {
  const count = 20_000;
  const metadata =
    '<dc:creator id="a">가</dc:creator>'.repeat(count) + '<meta refines="#a"/>'.repeat(count);
  const spent = cpuTimeOf(() =>
    expect(read({ metadata }).metadata.contributors).toHaveLength(count - 1),
  );
  expect(spent).toBeLessThan(2000);
});
