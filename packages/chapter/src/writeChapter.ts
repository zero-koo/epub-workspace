import { NS, type XmlAdapter, type XmlElement, type XmlNode } from "@epub/xml";
import { ALIGN_CLASSES } from "./align.js";
import type {
  Align,
  Block,
  ChapterDoc,
  FootnoteBlock,
  Image,
  Inline,
  ListItem,
  Mark,
} from "./document.js";
import { writableHref } from "./href.js";
import { NOT_XML } from "./validateShape.js";
import { losesWhitespace, PRESERVE } from "./whitespace.js";

/** 본문 말고 페이지에 필요한 것. 챕터 문서에는 없어 부르는 쪽이 준다. */
export interface ChapterPage {
  xml: Pick<XmlAdapter, "serializeXML">;
  /** `<title>` 이 된다. 본문에는 나오지 않는다. */
  title: string;
  /** 책의 언어(BCP 47). */
  language: string;
  /** 에셋 id 를 `<img src>` 에 적을 주소로 바꾼다. 내보내기는 아카이브 안의 경로, 미리보기는 서명된 주소다. */
  imageSrc: (assetId: string) => string;
  /** `<link>` 로 적을 주소. 페이지에서 본 상대 경로다. */
  stylesheets?: readonly string[];
}

/** 빈 `<title>` 은 epubcheck 오류다. 제목 없는 챕터도 저장된다. */
const UNTITLED = "-";

/** 적힌 글자가 작가가 지은 제목이 아니라 빈자리를 채운 것이라는 표시. 다시 읽을 때 빈 제목으로 되돌린다. */
export const UNTITLED_ATTRIBUTE = "data-untitled";

/** 바깥부터 적는 마크의 순서. 루비가 가장 밖이라 일부에만 굵게나 링크가 있어도 `<ruby>` 하나로 남는다. */
const MARK_LAYERS = [
  "ruby",
  "link",
  "footnote",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "superscript",
  "subscript",
] as const satisfies readonly Mark["type"][];

/** 챕터를 EPUB 3 의 XHTML 파일로 쓴다. 미리보기와 내보내기가 함께 쓴다(ADR-0004). `validateShape` 를 통과한 문서를 받는다. */
export function writeChapter(
  doc: ChapterDoc,
  { xml, title, language, imageSrc, stylesheets = [] }: ChapterPage,
): string {
  const name = title.replaceAll(NOT_XML, "").trim();
  const head = [
    name === ""
      ? element("title", { [UNTITLED_ATTRIBUTE]: "" }, [text(UNTITLED)])
      : element("title", {}, [text(name)]),
    ...stylesheets.map((href) => element("link", { rel: "stylesheet", type: "text/css", href })),
  ];
  const html = element("html", { lang: language }, [
    element("head", {}, head),
    element("body", {}, writeBlocks(doc.content, imageSrc)),
  ]);
  return xml.serializeXML({
    ...html,
    attributes: [...html.attributes, { ns: NS.xml, name: "lang", value: language }],
  });
}

type ImageSrc = ChapterPage["imageSrc"];

const writeBlocks = (blocks: readonly (Block | FootnoteBlock)[], imageSrc: ImageSrc) =>
  blocks.map((block) => writeBlock(block, imageSrc));

function writeBlock(block: Block | FootnoteBlock, imageSrc: ImageSrc): XmlElement {
  switch (block.type) {
    case "paragraph":
      return writeLine("p", block.content, block.attrs?.align);
    case "heading":
      return writeLine(`h${block.attrs.level}`, block.content, block.attrs.align);
    case "horizontal_rule":
      return element("hr");
    case "blockquote":
      return element("blockquote", {}, writeBlocks(block.content, imageSrc));
    case "bullet_list":
      return element("ul", {}, writeItems(block.content, imageSrc));
    case "ordered_list": {
      const { start } = block.attrs;
      const attributes: Record<string, string> = start === 1 ? {} : { start: String(start) };
      return element("ol", attributes, writeItems(block.content, imageSrc));
    }
    case "image":
      return writeImage(block, imageSrc);
    case "footnote_block":
      return withEpubType(
        "footnote",
        element("aside", { id: block.attrs.id }, writeBlocks(block.content, imageSrc)),
      );
  }
}

const writeItems = (items: readonly ListItem[], imageSrc: ImageSrc) =>
  items.map((item) => element("li", {}, writeBlocks(item.content, imageSrc)));

function writeImage({ attrs, content = [] }: Image, imageSrc: ImageSrc): XmlElement {
  const image = element("img", { src: imageSrc(attrs.src), alt: attrs.alt });
  return element(
    "figure",
    {},
    content.length > 0 ? [image, writeLine("figcaption", content)] : [image],
  );
}

/** 인라인을 담는 요소. 줄 끝의 `<br/>` 하나는 보이지 않으므로 빈 줄과 줄바꿈으로 끝나는 줄에는 하나를 더 적는다. */
function writeLine(name: string, content: readonly Inline[] = [], align?: Align): XmlElement {
  const isOpenEnded = content.at(-1)?.type !== "text";
  const attributes = {
    // 미리보기가 주는 편집기의 문서에는 정하지 않은 정렬이 `null` 로 있다.
    ...(align ? { class: ALIGN_CLASSES[align] } : {}),
    ...(hasFragileSpace(content) ? { style: PRESERVE } : {}),
  };
  return element(name, attributes, [
    ...writeInlines(content, MARK_LAYERS),
    ...(isOpenEnded ? [element("br")] : []),
  ]);
}

/** 읽는 쪽은 루비의 안과 밖에서 공백을 따로 정리한다. 그래서 줄 전체와 루비를 모두 본다. */
function hasFragileSpace(content: readonly Inline[]): boolean {
  const lines = runsOf(content, (inline) => inline.type).map(plainText);
  const rubies = runsOf(content, (inline) => keyOf(markOf(inline, "ruby"))).flatMap((run) => {
    const ruby = markOf(run[0], "ruby");
    return ruby === undefined ? [] : [plainText(run), ruby.attrs.reading];
  });
  return [...lines, ...rubies].some(losesWhitespace);
}

const plainText = (inlines: readonly Inline[]) =>
  inlines.map((inline) => (inline.type === "text" ? inline.text : "")).join("");

function writeInlines(
  inlines: readonly Inline[],
  [layer, ...inner]: readonly Mark["type"][],
): XmlNode[] {
  if (layer === undefined) {
    return inlines.map((inline) => (inline.type === "text" ? text(inline.text) : element("br")));
  }
  return runsOf(inlines, (inline) => keyOf(markOf(inline, layer))).flatMap((run) => {
    const mark = markOf(run[0], layer);
    const children = writeInlines(run, inner);
    return mark === undefined ? children : writeMark(mark, children);
  });
}

function writeMark(mark: Mark, children: XmlNode[]): XmlNode[] {
  switch (mark.type) {
    case "bold":
      return [element("strong", {}, children)];
    case "italic":
      return [element("em", {}, children)];
    case "underline":
      return [element("u", {}, children)];
    case "strikethrough":
      return [element("s", {}, children)];
    case "superscript":
      return [element("sup", {}, children)];
    case "subscript":
      return [element("sub", {}, children)];
    case "ruby":
      return [element("ruby", {}, [...children, element("rt", {}, [text(mark.attrs.reading)])])];
    case "link": {
      const href = writableHref(mark.attrs.href);
      return href === undefined ? children : [element("a", { href }, children)];
    }
    case "footnote":
      return [withEpubType("noteref", element("a", { href: `#${mark.attrs.id}` }, children))];
  }
}

const markOf = <Type extends Mark["type"]>(inline: Inline, type: Type) =>
  inline.type === "text"
    ? inline.marks?.find((mark): mark is Extract<Mark, { type: Type }> => mark.type === type)
    : undefined;

const keyOf = (mark: Mark | undefined) =>
  mark === undefined ? "" : JSON.stringify("attrs" in mark ? mark.attrs : mark.type);

type Run<Item> = [Item, ...Item[]];

/** 키가 같은 이웃끼리 묶는다. */
function runsOf<Item>(items: readonly Item[], key: (item: Item) => string): Run<Item>[] {
  const runs: Run<Item>[] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (last !== undefined && key(last[0]) === key(item)) {
      last.push(item);
    } else {
      runs.push([item]);
    }
  }
  return runs;
}

const text = (value: string): XmlNode => ({ kind: "text", text: value });

const element = (
  name: string,
  attributes: Record<string, string> = {},
  children: readonly XmlNode[] = [],
): XmlElement => ({
  kind: "element",
  ns: NS.xhtml,
  name,
  attributes: Object.entries(attributes).map(([key, value]) => ({ ns: "", name: key, value })),
  children,
});

const withEpubType = (type: string, target: XmlElement): XmlElement => ({
  ...target,
  attributes: [{ ns: NS.epub, name: "type", value: type }, ...target.attributes],
});
