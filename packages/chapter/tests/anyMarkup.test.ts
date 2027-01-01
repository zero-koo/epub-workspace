/** 누가 만들었는지 모르는 XHTML. 무엇이 들었든 글자를 잃지 않고, 위험한 것이 남지 않고, 결과가 챕터 문서다. */

import { array, assert, constantFrom, letrec, oneof, property, record, tuple } from "fast-check";
import { expect, it } from "vitest";
import { type ChapterNode, readChapter, validateShape, writeChapter } from "../src/index.js";
import { FILE, PAGE, page, plain } from "./xhtml.js";

const TOKEN = /토큰\d+번/gu;

interface Soup {
  name: string;
  attributes: Record<string, string>;
  children: Soup[];
}

const NAMES = [
  ..."div section p span h1 h4 ul ol li blockquote figure figcaption table tr td dl dt dd pre".split(
    " ",
  ),
  ..."b i u s sub sup q ruby rb rt rtc rbc code small video object widget o:custom svg text".split(
    " ",
  ),
];

const STYLES = [
  "text-align: center",
  "vertical-align: super",
  "font-weight: bold",
  "white-space: pre-wrap",
  "color: red; font-style: italic",
];
const IDS = ["n1", "n2", "1", "각주"];

const tag = oneof(
  {
    weight: 6,
    arbitrary: record({
      name: constantFrom(...NAMES),
      attributes: constantFrom<Record<string, string>>(
        {},
        {},
        { onclick: "steal()" },
        { start: "3", id: "n1" },
        ...STYLES.map((style) => ({ style })),
      ),
    }),
  },
  {
    weight: 2,
    arbitrary: constantFrom(
      ...IDS.map((id) => `#${id}`),
      "https://e.com/a",
      "javascript:steal()",
      "ch2.xhtml",
    ).map((href) => ({ name: "a", attributes: { href } })),
  },
  {
    weight: 1,
    arbitrary: constantFrom(...IDS).map((id) => ({
      name: "aside",
      attributes: { "epub:type": "footnote", id },
    })),
  },
);

const leaf = constantFrom<Soup>(
  { name: "#text", attributes: {}, children: [] },
  { name: "#text", attributes: {}, children: [] },
  { name: "#space", attributes: {}, children: [] },
  { name: "br", attributes: {}, children: [] },
  { name: "hr", attributes: {}, children: [] },
  { name: "img", attributes: { src: "a.png", alt: "그림" }, children: [] },
  { name: "img", attributes: { src: "https://evil.example/a.png" }, children: [] },
  { name: "script", attributes: { src: "https://evil.example/steal.js" }, children: [] },
  { name: "#script", attributes: {}, children: [] },
);

const { soup } = letrec<{ soup: Soup }>((tie) => ({
  soup: oneof(
    { maxDepth: 6, withCrossShrink: true },
    leaf,
    tuple(tag, array(tie("soup"), { maxLength: 5 })).map(([element, children]) => ({
      ...element,
      children,
    })),
  ),
}));

/** 글자마다 다른 이름을 붙여 어느 것이 없어졌는지 안다. `plainTokens` 는 제목 요소 밖에 있던 글자다. */
function render(nodes: readonly Soup[]) {
  let turn = 0;
  const plainTokens: string[] = [];
  const visit = ({ name, attributes: given, children }: Soup, isInHeading: boolean): string => {
    if (name === "#text") {
      turn += 1;
      if (!isInHeading) {
        plainTokens.push(`토큰${turn}번`);
      }
      return ` 토큰${turn}번`;
    }
    if (name === "#script") {
      return "<script>steal()</script>";
    }
    if (name === "#space") {
      return "\n  ";
    }
    const written = Object.entries(given)
      .map(([key, value]) => ` ${key}="${value}"`)
      .join("");
    const isHeading = isInHeading || name === "h1" || name === "h4";
    const inner = children.map((child) => visit(child, isHeading)).join("");
    return `<${name}${written}>${inner}</${name}>`;
  };
  const body = nodes.map((node) => visit(node, false)).join("");
  return { source: page(`<div xmlns:o="urn:o">${body}</div>`), plainTokens };
}

function headingsOf(node: ChapterNode): ChapterNode[] {
  if (node.type === "heading") {
    return [node];
  }
  return "content" in node ? (node.content ?? []).flatMap(headingsOf) : [];
}

function textsOf(node: ChapterNode): (ChapterNode & { type: "text" })[] {
  if (node.type === "text") {
    return [node];
  }
  return "content" in node ? (node.content ?? []).flatMap(textsOf) : [];
}

const tokensOf = (doc: ChapterNode) =>
  textsOf(doc).flatMap(({ text, marks = [] }) => {
    const readings = marks.map((mark) => (mark.type === "ruby" ? mark.attrs.reading : ""));
    return [text, ...readings].join(" ").match(TOKEN) ?? [];
  });

function nodeAt(doc: ChapterNode, path: readonly number[]): ChapterNode | undefined {
  return path.reduce<ChapterNode | undefined>(
    (parent, index) => (parent && "content" in parent ? parent.content?.[index] : undefined),
    doc,
  );
}

it("글자를 잃지 않고 안전한 챕터 문서가 된다", async () => {
  await assert(
    property(array(soup, { maxLength: 6 }), (nodes) => {
      const { source, plainTokens } = render(nodes);
      const { doc, warnings } = readChapter(source, FILE);
      expect(plain(validateShape(doc))).toStrictEqual(plain(doc));
      expect(tokensOf(doc)).toStrictEqual(expect.arrayContaining(source.match(TOKEN) ?? []));
      // `<ruby><h1>가</h1><rt>나</rt></ruby>` 의 읽기는 제목 요소 밖에 있어도 제목에 붙는 것이 맞다.
      const headingTexts = headingsOf(doc).flatMap(textsOf);
      const inHeadings = new Set(headingTexts.flatMap(({ text }) => text.match(TOKEN) ?? []));
      expect(plainTokens.filter((token) => inHeadings.has(token))).toStrictEqual([]);

      const report = JSON.stringify(warnings);
      expect(report).not.toMatch(/토큰|그림|각주/u);
      expect(new Set(warnings.map(({ code }) => code)).size).toBe(warnings.length);
      for (const { path } of warnings) {
        expect(nodeAt(doc, path)).toBeDefined();
      }

      const xhtml = writeChapter(doc, PAGE);
      expect(xhtml).not.toMatch(/script|onclick|steal|evil/u);
      const again = readChapter(xhtml, FILE);
      expect(again.warnings).toStrictEqual([]);
      expect(tokensOf(again.doc)).toStrictEqual(tokensOf(doc));
    }),
    { numRuns: 3000 },
  );
}, 30_000);
