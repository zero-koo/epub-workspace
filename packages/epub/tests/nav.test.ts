import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertNoUnexpectedIssues,
  openToolchain,
  readKnownWarnings,
  validateEpub,
} from "@epub/epub-validate";
import { attributeOf, childElements, NS, textOf, type XmlElement } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { array, assert, constantFrom, letrec, option, property, record, string } from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type NonEmpty,
  readToc,
  type SpineChapter,
  type Toc,
  type TocEntry,
  type TocTarget,
  writeEpubZip,
  writeNav,
  writeOpf,
} from "../src/index.js";

const NAV_PATH = "OEBPS/nav.xhtml";

const link = (title: string, target: TocTarget, ...children: TocEntry[]): TocEntry => ({
  title,
  target,
  children,
});

const spineOf = (...paths: NonEmpty<string>): NonEmpty<SpineChapter> => {
  const [first, ...rest] = paths;
  return [{ path: first, title: "첫" }, ...rest.map((path) => ({ path, title: "다음" }))];
};

const SPINE = spineOf("OEBPS/c1.xhtml", "OEBPS/c2.xhtml", "OEBPS/c3.xhtml");
const C1 = { path: "OEBPS/c1.xhtml" };
const C2 = { path: "OEBPS/c2.xhtml" };
const C3 = { path: "OEBPS/c3.xhtml" };

const navXml = (items: string) =>
  `<!DOCTYPE html><html xmlns="${NS.xhtml}" xmlns:epub="${NS.epub}"><head><title>t</title></head><body>
  <nav epub:type="landmarks"><ol><li><a href="c3.xhtml">본문</a></li></ol></nav>
  <section><nav epub:type="x toc"><h1>차례</h1><ol>${items}</ol></nav></section></body></html>`;

const ncxXml = (points: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">
<ncx xmlns="${NS.ncx}" version="2005-1"><head/><docTitle><text>책</text></docTitle><navMap>${points}</navMap></ncx>`;

const point = (order: number, title: string, src: string, children = "") =>
  `<navPoint id="p${order}" playOrder="${order}"><navLabel><text>${title}</text></navLabel><content src="${src}"/>${children}</navPoint>`;

const readNav = (items: string, spine = SPINE, path = NAV_PATH) =>
  readToc({ path, xml: navXml(items) }, spine);

const writeToc = (toc: Toc, language = "ko", path = NAV_PATH) =>
  writeNav({ path, language, toc, landmarks: { bodyStart: C1.path } });

const roundTrip = (toc: Toc, spine = SPINE, path = NAV_PATH) =>
  readToc({ path, xml: writeToc(toc, "ko", path) }, spine);

const elementsNamed = (element: XmlElement, name: string): XmlElement[] =>
  childElements(element).flatMap((child) => [
    ...(child.name === name ? [child] : []),
    ...elementsNamed(child, name),
  ]);

describe("쓰고 읽기", () => {
  it("중첩, 묶는 제목, 조각이 그대로다", () => {
    const toc: Toc = [
      {
        title: "1부",
        children: [
          link("1화", C1, link("장면", { ...C1, fragment: "장면 1#%?" }, link("더 깊이", C2))),
          link("2화", C2),
        ],
      },
      link("후기", C3),
    ];
    expect(roundTrip(toc)).toEqual({ toc, warnings: [] });
  });

  it("무작위 목차가 어느 폴더에서 읽고 써도 그대로다", async () => {
    const paths = [
      "책/본문/1화 시작.xhtml",
      "책/a:b.xhtml",
      "100%.xhtml",
      "책/50%25?#&.xhtml",
    ] as const;
    const target = record({
      path: constantFrom(...paths),
      fragment: option(string({ minLength: 1, unit: "grapheme" }), { nil: undefined }),
    }).map(
      ({ path, fragment }): TocTarget => (fragment === undefined ? { path } : { path, fragment }),
    );
    const title = string({ minLength: 1, unit: "grapheme" }).filter(
      (text) => text.trim() === text && !/\s\s/u.test(text),
    );
    const { entries } = letrec<{ entry: TocEntry; entries: TocEntry[] }>((tie) => ({
      entry: record({
        title,
        target: option(target, { nil: undefined }),
        children: tie("entries"),
      }).map(({ title: text, target: to, children }): TocEntry => {
        const [first, ...rest] = children;
        return to === undefined && first
          ? { title: text, children: [first, ...rest] }
          : link(text, to ?? { path: paths[0] }, ...children);
      }),
      entries: array(tie("entry"), { maxLength: 4, depthIdentifier: "toc" }),
    }));
    await assert(
      property(
        entries,
        constantFrom("nav.xhtml", "책/nav.xhtml", "다른/곳/nav.xhtml"),
        (list, path) => {
          const toc: Toc = [link("처음", { path: paths[0] }), ...list];
          expect(roundTrip(toc, spineOf(...paths), path)).toEqual({ toc, warnings: [] });
        },
      ),
      { numRuns: 300 },
    );
  });

  it("1 000개 항목을 다룬다", () => {
    const paths = Array.from({ length: 1000 }, (_, at) => `OEBPS/text/${at + 1}화.xhtml`);
    const [first, ...rest] = paths.map((path, at) => link(`${at + 1}화`, { path }));
    const toc: Toc = [first!, ...rest];
    expect(roundTrip(toc, spineOf(paths[0]!, ...paths.slice(1)))).toEqual({ toc, warnings: [] });
  });
});

describe("NCX", () => {
  it("playOrder 가 아니라 문서 순서로 읽고 중첩을 지킨다", () => {
    const xml = ncxXml(
      point(
        9,
        "1부",
        "Text/c2.xhtml",
        point(5, "2화", "Text/c2.xhtml#s1") + point(1, "1화", "Text/c1.xhtml"),
      ) + point(2, "후기", "Text/c3.xhtml"),
    );
    const spine = spineOf("OPS/Text/c1.xhtml", "OPS/Text/c2.xhtml", "OPS/Text/c3.xhtml");
    expect(readToc({ path: "OPS/toc.ncx", xml }, spine)).toEqual({
      toc: [
        link(
          "1부",
          { path: "OPS/Text/c2.xhtml" },
          link("2화", { path: "OPS/Text/c2.xhtml", fragment: "s1" }),
          link("1화", { path: "OPS/Text/c1.xhtml" }),
        ),
        link("후기", { path: "OPS/Text/c3.xhtml" }),
      ],
      warnings: [],
    });
  });

  it("아주 깊게 겹친 목차도 항목을 잃지 않고 다시 쓸 수 있다", () => {
    const depth = 250;
    const nested = Array.from({ length: depth }).reduce<string>(
      (inner, _, at) => point(at, `${depth - at}`, "c1.xhtml", inner),
      "",
    );
    const { toc, warnings } = readToc({ path: "OEBPS/toc.ncx", xml: ncxXml(nested) }, SPINE);
    const titles = (entries: readonly TocEntry[]): string[] =>
      entries.flatMap(({ title, children }) => [title, ...titles(children)]);
    expect(titles(toc)).toEqual(Array.from({ length: depth }, (_, at) => `${at + 1}`));
    expect(warnings).toEqual([]);
    expect(roundTrip(toc).toc).toEqual(toc);
  });

  it("같은 목차면 nav.xhtml 과 같은 값이 나온다", () => {
    const ncx = ncxXml(point(1, " 1화\n 시작 ", "c1.xhtml", point(2, "장면", "c1.xhtml#s")));
    const nav = `<li><a href="c1.xhtml"> 1화\n 시작 </a><ol><li><a href="c1.xhtml#s">장면</a></li></ol></li>`;
    expect(readToc({ path: "OEBPS/toc.ncx", xml: ncx }, SPINE)).toEqual(readNav(nav));
  });
});

describe("스파인으로 만들기", () => {
  const spine: NonEmpty<SpineChapter> = [
    { ...C2, title: " 프롤로그\n" },
    { ...C1, title: "1화" },
  ];
  const fromSpine = [link("프롤로그", C2), link("1화", C1)];

  it("목차 파일이 없으면 스파인의 순서와 챕터 제목으로 만든다", () => {
    expect(readToc(undefined, spine)).toEqual({ toc: fromSpine, warnings: [] });
  });

  it.each([
    ["깨진 XML", "<html><body>"],
    ["XXE", `<!DOCTYPE ncx [<!ENTITY x SYSTEM "file:///etc/passwd">]><ncx><navMap/></ncx>`],
    [
      "toc 가 없는 목차 문서",
      `<html xmlns="${NS.xhtml}"><body><nav><ol><li><a href="c1.xhtml">x</a></li></ol></nav></body></html>`,
    ],
    ["항목이 없는 목차 문서", navXml("")],
    ["항목이 없는 NCX", ncxXml("")],
  ])("%s 이면 스파인으로 만들고 알린다", (_, xml) => {
    expect(readToc({ path: NAV_PATH, xml }, spine)).toEqual({
      toc: fromSpine,
      warnings: [{ code: "unusable-toc" }],
    });
  });
});

describe("href", () => {
  it.each([
    ["OEBPS/nav/toc.xhtml", "../text/a.xhtml", "OEBPS/text/a.xhtml"],
    ["nav.xhtml", "a.xhtml#", "a.xhtml"],
    ["nav.xhtml", "각.xhtml".normalize("NFD"), "각.xhtml"],
    ["nav.xhtml", encodeURIComponent("각.xhtml"), "각.xhtml".normalize("NFD")],
  ])("%s 의 %s 는 %s 다", (path, href, expected) => {
    expect(readNav(`<li><a href="${href}">x</a></li>`, spineOf(expected), path)).toEqual({
      toc: [link("x", { path: expected })],
      warnings: [],
    });
  });

  it("조각만 있으면 목차 파일 자신을 가리킨다", () => {
    const { toc } = readNav(`<li><a href="#%EA%B0%80">x</a></li>`, spineOf(NAV_PATH));
    expect(toc).toEqual([link("x", { path: NAV_PATH, fragment: "가" })]);
  });

  it.each([
    "none.xhtml",
    "../../c1.xhtml",
    "/OEBPS/c1.xhtml",
    "https://example.com/OEBPS/c1.xhtml",
    "//example.com/c1.xhtml",
    "C1.xhtml",
    "",
  ])("책에 없는 곳(%s)을 가리키는 항목은 알리고 뺀다", (href) => {
    expect(
      readNav(`<li><a href="${href}">없음</a></li><li><a href="c1.xhtml">1화</a></li>`),
    ).toEqual({
      toc: [link("1화", C1)],
      warnings: [{ code: "broken-link", title: "없음" }],
    });
  });

  it("없는 파일을 가리켜도 하위 항목이 살아 있으면 묶는 제목으로 남긴다", () => {
    const xml = ncxXml(point(1, "1부", "part1.xhtml", point(2, "1화", "c1.xhtml")));
    expect(readToc({ path: "OEBPS/toc.ncx", xml }, SPINE)).toEqual({
      toc: [{ title: "1부", children: [link("1화", C1)] }],
      warnings: [{ code: "broken-link", title: "1부" }],
    });
  });

  it("갈 곳이 없는 항목과 하위 항목이 모두 빠진 묶는 제목도 알린다", () => {
    const { toc, warnings } = readNav(
      `<li><span>머리</span></li><li><span>1부</span><ol><li><a href="x.xhtml">없음</a></li></ol></li><li><a href="c1.xhtml">1화</a></li>`,
    );
    expect(toc).toEqual([link("1화", C1)]);
    expect(warnings.map((warning) => "title" in warning && warning.title)).toEqual([
      "머리",
      "없음",
      "1부",
    ]);
  });

  it("모든 항목이 없는 파일을 가리키면 스파인으로 만든다", () => {
    const { toc, warnings } = readNav(`<li><a href="x.xhtml">없음</a></li>`);
    expect(toc.map(({ target }) => target)).toEqual([C1, C2, C3]);
    expect(warnings).toEqual([{ code: "broken-link", title: "없음" }, { code: "unusable-toc" }]);
  });
});

describe("제목", () => {
  it.each([
    ["태그", "<b>1</b>화 <i>시<u>작</u></i>", "1화 시작"],
    ["앞뒤 공백과 줄바꿈", "\n   1화\n\t 시작 ", "1화 시작"],
    ["줄바꿈 태그", "1화<br/>시작", "1화 시작"],
    ["특수 문자", "A &amp; B &lt;c&gt; &quot;d&quot; &#128512;", 'A & B <c> "d" 😀'],
    ["루비", "<ruby>漢<rp>(</rp><rt>한</rt><rp>)</rp></ruby>자", "漢자"],
    ["이미지", `<img src="t.png" alt="1화"/>`, "1화"],
    ["주석", "1<!-- 메모 -->화", "1화"],
  ])("%s 를 글로 읽는다", (_, markup, expected) => {
    const { toc } = readNav(`<li><a href="c1.xhtml">${markup}</a></li>`);
    expect(toc).toEqual([link(expected, C1)]);
  });

  it("글이 없으면 title 속성을 읽는다", () => {
    const { toc } = readNav(`<li><a href="c1.xhtml" title="1화"><img src="t.png"/></a></li>`);
    expect(toc).toEqual([link("1화", C1)]);
  });

  it("태그처럼 생긴 제목을 글로 쓴다", () => {
    const title = `</a><script>alert("1")</script> & ]]> <!--`;
    const xml = writeToc([link(title, C1)]);
    expect(elementsNamed(nodeXmlAdapter.parseXML(xml), "script")).toEqual([]);
    expect(readToc({ path: NAV_PATH, xml }, SPINE).toc).toEqual([link(title, C1)]);
  });

  it("XML 에 쓸 수 없는 글자와 앞뒤 공백을 치우고 쓴다", () => {
    expect(roundTrip([link("  1화\u0000\u000B시작\uD800 \n", C1)]).toc).toEqual([
      link("1화 시작", C1),
    ]);
  });

  it.each([
    ["ko-KR", "제목 없음"],
    ["en", "Untitled"],
    ["kok", "Untitled"],
  ])("언어가 %s 인 책의 빈 제목은 「%s」 로 쓴다", (language, expected) => {
    const xml = writeToc([link(" ", C1)], language);
    expect(readToc({ path: NAV_PATH, xml }, SPINE).toc).toEqual([link(expected, C1)]);
  });
});

describe("랜드마크", () => {
  const landmarksOf = (landmarks: { cover?: string; bodyStart: string }) => {
    const xml = writeNav({
      path: "OEBPS/nav.xhtml",
      language: "ko",
      toc: [link("1화", C1)],
      landmarks,
    });
    const nav = elementsNamed(nodeXmlAdapter.parseXML(xml), "nav").find(
      (element) => attributeOf(element, "type", NS.epub) === "landmarks",
    );
    return elementsNamed(nav!, "a").map((anchor) => [
      attributeOf(anchor, "type", NS.epub),
      attributeOf(anchor, "href"),
      textOf(anchor),
    ]);
  };

  it("표지, 목차, 본문 시작을 쓴다", () => {
    expect(
      landmarksOf({ cover: "OEBPS/text/cover.xhtml", bodyStart: "OEBPS/text/1.xhtml" }),
    ).toEqual([
      ["cover", "text/cover.xhtml", "표지"],
      ["toc", "nav.xhtml#toc", "목차"],
      ["bodymatter", "text/1.xhtml", "본문"],
    ]);
  });

  it("책의 언어를 적고, 랜드마크는 화면에 보이지 않게 한다", () => {
    const xml = writeNav({
      path: NAV_PATH,
      language: "en-US",
      toc: [link("One", C1)],
      landmarks: { cover: C2.path, bodyStart: C1.path },
    });
    const html = nodeXmlAdapter.parseXML(xml);
    expect([attributeOf(html, "lang"), attributeOf(html, "lang", NS.xml)]).toEqual([
      "en-US",
      "en-US",
    ]);
    const [toc, landmarks] = elementsNamed(html, "nav");
    expect(attributeOf(toc!, "hidden")).toBeUndefined();
    expect(attributeOf(landmarks!, "hidden")).toBe("hidden");
    expect(elementsNamed(landmarks!, "a").map(textOf)).toEqual([
      "Cover",
      "Contents",
      "Start of Content",
    ]);
  });

  it("표지가 없으면 빼고 쓴다", () => {
    expect(landmarksOf({ bodyStart: "1.xhtml" }).map(([type]) => type)).toEqual([
      "toc",
      "bodymatter",
    ]);
  });
});

const page = (body: string) =>
  `<html xmlns="${NS.xhtml}"><head><title>글</title></head><body>${body}</body></html>`;

async function writeBook(file: string, nav: string, chapters: readonly string[]) {
  const text = (value: string) => new TextEncoder().encode(value);
  const navPath = "OEBPS/nav/nav.xhtml";
  const opf = writeOpf(
    {
      title: "시험",
      language: "ko",
      metadata: { subjects: [], contributors: [] },
      identifier: "urn:uuid:11111111-1111-4111-8111-111111111111",
      modifiedAt: 0,
      navPath,
      manifest: [navPath, ...chapters].map((path) => ({
        path,
        mediaType: "application/xhtml+xml",
      })),
      spine: [...chapters],
    },
    "OEBPS/content.opf",
  );
  const container = `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  await writeFile(
    file,
    writeEpubZip([
      { path: "META-INF/container.xml", data: text(container) },
      { path: "OEBPS/content.opf", data: text(opf) },
      { path: navPath, data: text(nav) },
      ...chapters.map((path) => ({ path, data: text(page(`<p id="장면">글</p>`)) })),
    ]),
  );
}

describe("epubcheck", () => {
  it("쓴 목차 문서에 오류도 경고도 없다", { timeout: 60_000 }, async () => {
    const cover = "OEBPS/text/표지.xhtml";
    const chapters = Array.from({ length: 1000 }, (_, at) => `OEBPS/text/${at + 1}화.xhtml`);
    const [first, second, ...rest] = chapters.map((path, at) => link(`${at + 1}화 <&>`, { path }));
    const nav = writeNav({
      path: "OEBPS/nav/nav.xhtml",
      language: "ko",
      toc: [
        { title: "1부", children: [first!, link(" ", { path: chapters[0]!, fragment: "장면" })] },
        second!,
        ...rest,
      ],
      landmarks: { cover, bodyStart: chapters[0]! },
    });
    const folder = await mkdtemp(join(tmpdir(), "nav-test-"));
    try {
      const file = join(folder, "nav.epub");
      await writeBook(file, nav, [cover, ...chapters]);
      const outcome = await validateEpub(await openToolchain(), file);
      const known = await readKnownWarnings();
      expect(() => assertNoUnexpectedIssues("nav.epub", outcome, known)).not.toThrow();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
