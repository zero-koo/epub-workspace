import {
  attributeOf,
  childElements,
  NS,
  textOf,
  type XmlAdapter,
  type XmlElement,
  type XmlNode,
  type XmlText,
} from "@epub/xml";
import type {
  Block,
  ChapterDoc,
  ChapterNode,
  FootnoteBlock,
  Inline,
  ListItem,
  Mark,
} from "./document.js";
import { writableHref } from "./href.js";
import {
  addText,
  append,
  type Chapter,
  type Context,
  emit,
  flush,
  hasEventHandler,
  type ImportWarning,
  type ImportWarningCode,
  newFlow,
  passWarnings,
  placeWarnings,
  release,
  SCRIPTS,
  warn,
  withMark,
  withoutMarks,
  withStyles,
} from "./importContext.js";
import { findFootnotes, footnoteIdOf, hasRole, isInsideBook } from "./importFootnotes.js";
import { type Ruby, toInlines } from "./inlines.js";
import { normalize } from "./normalize.js";
import { MAX_LIST_START, validateShape } from "./validateShape.js";
import { collapse, isBlank } from "./whitespace.js";
import { UNTITLED_ATTRIBUTE } from "./writeChapter.js";

export interface ChapterFile {
  xml: Pick<XmlAdapter, "parseXML">;
  /** `ch1.xhtml` 같은 이 파일의 이름. 제 파일을 이름까지 적어 가리키는 각주 표시(`ch1.xhtml#fn1`)를 알아본다. */
  fileName: string;
  /** XHTML 에 적힌 주소를 `image.src` 로 바꾼다. 책에 없는 이미지면 `undefined` 를 주고, 그러면 빼고 경고한다. 없으면 그대로 둔다. */
  imageSrc?: (address: string) => string | undefined;
  /** 스타일시트가 요소에 정한 CSS 선언(`text-align: center`). `style` 속성과 같은 규칙으로 읽는다. 없으면 `style` 만 본다. */
  styleOf?: (element: XmlElement) => string;
}

export interface ImportedChapter {
  doc: ChapterDoc;
  /** `<title>` 의 글. 없거나 비었으면 `undefined`, `writeChapter` 가 제목 없는 챕터라고 적은 것이면 빈 글자다. */
  title: string | undefined;
  warnings: ImportWarning[];
}

/**
 * EPUB 의 XHTML 파일을 챕터 문서로 읽는다. `writeChapter` 의 짝이다.
 *
 * 스키마 밖의 마크업은 글자를 남기고 낮추며 경고를 준다. 규칙은 docs/ARCHITECTURE.md §7.2 에 있다. XML 이 깨졌으면 `XmlError`, 상한을 넘으면 `ChapterError` 를 던진다.
 */
export function readChapter(
  source: string,
  { xml, fileName, imageSrc = (address) => address, styleOf = () => "" }: ChapterFile,
): ImportedChapter {
  const root = xml.parseXML(source);
  const chapter: Chapter = {
    ...findFootnotes(root),
    fileName,
    imageSrc,
    styleOf,
    title: undefined,
    footnotes: new Map(),
    warnings: new Map(),
    markSize: 0,
  };
  const page: Context = {
    chapter,
    flow: newFlow(),
    marks: [],
    keepsWhitespace: false,
    heading: undefined,
    align: undefined,
    ruby: undefined,
  };
  const [first = emptyParagraph(), ...rest] = readBlocks([root], page);
  const doc: ChapterDoc = { type: "doc", content: [first, ...rest, ...chapter.footnotes.values()] };
  return {
    doc: validateShape(normalize(doc)),
    title: chapter.title,
    warnings: placeWarnings(chapter, doc),
  };
}

const emptyParagraph = (): Block & { type: "paragraph" } => ({ type: "paragraph" });

/** 요소 하나를 읽는 법. `read` 는 요소의 마크와 `style` 이 이미 든 문맥을 받는다. */
interface Rule {
  /** 앞에 모인 글자를 먼저 블록으로 만든다. 그래야 글자와 경고가 이 요소의 것과 섞이지 않는다. */
  readonly isBlock: boolean;
  readonly mark?: Mark;
  readonly warning?: ImportWarningCode;
  readonly read: Reader;
}

type Reader = (element: XmlElement, context: Context) => void;

const inline = (read: Reader, warning?: ImportWarningCode): Rule => ({
  isBlock: false,
  read,
  ...(warning !== undefined && { warning }),
});

const block = (read: Reader, warning?: ImportWarningCode): Rule => ({
  ...inline(read, warning),
  isBlock: true,
});

const readInline: Reader = (element, context) => readNodes(element.children, context);

const readBlock: Reader = (element, context) => {
  readInline(element, context);
  flush(context);
};

/** `<p>` 처럼 비어 있어도 한 줄인 것. */
const readLine: Reader = (element, context) => {
  const { blocks } = context.flow;
  const before = blocks.length;
  readInline(element, context);
  flush(context, { isLine: blocks.length === before });
  // 캡션의 문단은 줄바꿈으로 이을 수 있다.
  if (blocks.length > before + 1 && element.name !== "figcaption") {
    warn("structure-lowered", context, blocks[before]);
  }
};

const heading = (level: 1 | 2 | 3, warning?: ImportWarningCode) =>
  block((element, context) => readLine(element, { ...context, heading: level }), warning);

type PlainMark = Exclude<Mark["type"], "ruby" | "link" | "footnote">;

const marked = (type: PlainMark): Rule => ({
  ...inline(readInline),
  mark: { type },
});

const skip: Reader = () => undefined;

const readHead: Reader = (head, context) => {
  for (const child of childElements(head)) {
    if (child.name === "title") {
      const isUntitled = attributeOf(child, UNTITLED_ATTRIBUTE) !== undefined;
      context.chapter.title = isUntitled ? "" : collapse(textOf(child)).trim() || undefined;
    } else if (child.name === "script") {
      warn("script-removed", context);
    }
  }
};

const readQuote: Reader = ({ children }, context) => {
  const [first, ...rest] = readBlocks(children, context);
  if (first !== undefined) {
    emit({ type: "blockquote", content: [first, ...rest] }, context);
  }
};

const readList: Reader = (list, context) => {
  const items: Block[][] = [];
  for (const child of list.children) {
    const blocks = readBlocks([child], context);
    const last = items.at(-1);
    if (
      child.kind === "element" &&
      child.name === "li" &&
      !context.chapter.footnoteIds.has(child)
    ) {
      items.push(blocks);
    } else if (last !== undefined) {
      // `<li>` 밖에 바로 놓인 것은 앞 항목에 붙인다.
      append(last, blocks);
    } else if (blocks.length > 0) {
      items.push(blocks);
    }
  }
  const [first, ...rest] = items.map(toListItem);
  if (first === undefined) {
    return;
  }
  const content = [first, ...rest] as const;
  emit(
    list.name === "ol"
      ? { type: "ordered_list", attrs: { start: startOf(list) }, content }
      : { type: "bullet_list", content },
    context,
  );
};

function toListItem(blocks: readonly Block[]): ListItem {
  const [first, ...rest] = blocks;
  return first?.type === "paragraph"
    ? { type: "list_item", content: [first, ...rest] }
    : { type: "list_item", content: [emptyParagraph(), ...blocks] };
}

const INTEGER = /^[+-]?\d+$/u;

function startOf(list: XmlElement): number {
  const written = attributeOf(list, "start")?.trim() ?? "";
  const start = INTEGER.test(written) ? Number(written) : 1;
  return start >= -MAX_LIST_START - 1 && start <= MAX_LIST_START ? start : 1;
}

/** 이미지 하나와 캡션이면 이미지 블록이고, 아니면 안에 든 것을 차례로 놓는다. */
const readFigure: Reader = ({ children }, context) => {
  const at = children.findIndex((child) => child.kind === "element" && child.name === "figcaption");
  const end = at === -1 ? children.length : at;
  const before = readBlocks(children.slice(0, end), context);
  const caption = readBlocks(children.slice(end, end + 1), context);
  const after = readBlocks(children.slice(end + 1), context);
  const [image, ...others] = [...before, ...after];
  const line = toCaption(caption);
  if (
    line !== undefined &&
    image?.type === "image" &&
    image.content === undefined &&
    others.length === 0
  ) {
    image.content = line;
    release(caption, context);
    emit(image, context);
  } else {
    for (const inner of [...before, ...caption, ...after]) {
      emit(inner, context);
    }
  }
};

/** 캡션의 문단들을 줄바꿈으로 잇는다. 목록이나 이미지가 들었으면 `undefined` 다. */
function toCaption(blocks: readonly Block[]): Inline[] | undefined {
  const line: Inline[] = [];
  for (const [index, paragraph] of blocks.entries()) {
    if (paragraph.type !== "paragraph" && paragraph.type !== "heading") {
      return;
    }
    if (index > 0) {
      line.push({ type: "hard_break" });
    }
    append(line, paragraph.content ?? []);
  }
  return line;
}

const readImage: Reader = (element, context) => {
  const src = attributeOf(element, "src") ?? attributeOf(element, "href", NS.xlink);
  const address = src ?? attributeOf(element, "href") ?? "";
  const alt = attributeOf(element, "alt") ?? "";
  const anchor = context.marks.find(({ type }) => type === "link" || type === "footnote");
  if (anchor?.type === "footnote") {
    // 그림으로 된 참조 표시. 블록이 되면 문장이 끊기고 각주로 가는 길이 사라진다.
    warn("image-removed", context);
    addText(alt.trim() || "*", context);
    return;
  }
  const image = isInsideBook(address) ? context.chapter.imageSrc(address) : undefined;
  if (image === undefined) {
    warn("image-removed", context);
    addText(alt, context);
    return;
  }
  flush(context);
  if (anchor !== undefined) {
    warn("link-removed", context);
  }
  emit({ type: "image", attrs: { src: image, alt } }, context);
};

const readAnchor: Reader = (element, context) => {
  const href = attributeOf(element, "href");
  if (href === undefined) {
    readInline(element, context);
    return;
  }
  const id = footnoteIdOf(href, context.chapter);
  if (id !== undefined) {
    readInline(element, withMark(context, { type: "footnote", attrs: { id } }));
  } else if (writableHref(href) === undefined) {
    warn(hasRole(element, ["noteref"]) ? "footnote-removed" : "link-removed", context);
    readInline(element, context);
  } else {
    readInline(element, withMark(context, { type: "link", attrs: { href: href.trim() } }));
  }
};

/** 각주로 가는 참조 표시가 들었는가. */
const hasReference = (element: XmlElement, chapter: Chapter): boolean =>
  (element.name === "a" &&
    footnoteIdOf(attributeOf(element, "href") ?? "", chapter) !== undefined) ||
  childElements(element).some((child) => hasReference(child, chapter));

/** `<sup>[<a href="#fn1">1</a>]</sup>` 의 첨자는 각주 표시의 모양이라, 괄호에만 첨자가 남지 않게 통째로 뺀다. */
const withoutReferenceScript = (element: XmlElement, inner: Context, outer: Context): Context => {
  const isScript = ({ marks }: Context) =>
    marks.some(({ type }) => type === "superscript" || type === "subscript");
  return isScript(inner) && !isScript(outer) && hasReference(element, inner.chapter)
    ? withoutMarks(inner, SCRIPTS)
    : inner;
};

const readRuby: Reader = (element, context) => {
  for (const { bases, readings } of segmentsOf(element, context)) {
    const read = readings.map((node) => readingOf(node, context));
    if (bases.length === 0) {
      addText(read.join(""), context);
    }
    for (const [index, nodes] of bases.entries()) {
      const isLast = index === bases.length - 1;
      const reading = read.slice(index, isLast ? undefined : index + 1).join("");
      const ruby: Ruby = { reading, hasBase: false };
      readNodes(nodes, { ...context, ruby });
      if (!ruby.hasBase) {
        // 읽기가 붙을 글자가 없으면 읽기를 글자로 남긴다.
        addText(reading, context);
      }
    }
  }
};

/** 이어진 글자 묶음들과 거기 붙은 읽기들. 앞에서부터 하나씩 짝짓고 남은 읽기는 마지막 묶음에 붙인다. */
interface RubySegment {
  readonly bases: XmlNode[][];
  readonly readings: XmlElement[];
}

/** 글자와 읽기가 번갈아 나오는 것, `<rb>` 가 있거나 없는 것, `<rbc>` 와 `<rtc>` 로 묶은 것을 모두 읽는다. */
function segmentsOf(element: XmlElement, { keepsWhitespace }: Context): RubySegment[] {
  let segment: RubySegment = { bases: [], readings: [] };
  const segments = [segment];
  /** `<rb>` 없이 이어지는 글자가 들어갈 곳. */
  let open: XmlNode[] | undefined;
  for (const node of rubyParts(element)) {
    if (node.kind === "element" && isReading(node)) {
      segment.readings.push(node);
      open = undefined;
      continue;
    }
    if (open === undefined && !keepsWhitespace && node.kind === "text" && isBlank(node.text)) {
      continue;
    }
    const isBase = node.kind === "element" && node.name === "rb";
    if (segment.readings.length > 0) {
      segment = { bases: [], readings: [] };
      segments.push(segment);
    }
    if (open === undefined || isBase) {
      open = [];
      segment.bases.push(open);
    }
    open.push(node);
    if (isBase) {
      open = undefined;
    }
  }
  return segments;
}

const isReading = ({ name }: XmlElement) => name === "rt" || name === "rtc";

function rubyParts(ruby: XmlElement): (XmlElement | XmlText)[] {
  return ruby.children.flatMap((node) => {
    if (node.kind === "text") {
      return [node];
    }
    // `<rp>` 의 괄호는 루비를 모르는 화면에만 보인다.
    if (node.kind !== "element" || node.name === "rp") {
      return [];
    }
    const isGroup =
      node.name === "rbc" ||
      (node.name === "rtc" && childElements(node).some(({ name }) => name === "rt"));
    return isGroup ? rubyParts(node) : [node];
  });
}

/** 읽기는 글자뿐이라 본문과 같은 규칙으로 읽은 뒤 글만 남긴다. */
function readingOf(element: XmlElement, context: Context): string {
  const inner: Context = { ...context, flow: newFlow(), marks: [], ruby: undefined };
  readNodes([element], inner);
  const { blocks, pieces } = inner.flow;
  const line = toInlines(pieces);
  release(blocks, context);
  passWarnings(inner, context);
  if (blocks.some(({ type }) => type === "image")) {
    warn("image-removed", context);
  }
  const marks = line.flatMap((node) => (node.type === "text" ? (node.marks ?? []) : []));
  if (marks.some(({ type }) => type === "link" || type === "footnote")) {
    warn("link-removed", context);
  }
  return plainTextOf([...blocks, ...line]);
}

function plainText(node: ChapterNode): string {
  if (node.type === "text") {
    return node.text;
  }
  const own = node.type === "image" ? node.attrs.alt : "";
  return own + plainTextOf("content" in node ? (node.content ?? []) : []);
}

/** 읽기 안에 또 든 루비는 글자들 뒤에 읽기를 한 번 적는다. */
const plainTextOf = (nodes: readonly ChapterNode[]) =>
  nodes
    .map((node, index) => {
      const reading = rubyReadingOf(node);
      return plainText(node) + (reading === rubyReadingOf(nodes[index + 1]) ? "" : reading);
    })
    .join("");

function rubyReadingOf(node: ChapterNode | undefined): string {
  const marks = node?.type === "text" ? (node.marks ?? []) : [];
  return marks.find((mark) => mark.type === "ruby")?.attrs.reading ?? "";
}

function readFootnote(element: XmlElement, id: string, context: Context): void {
  const footnote: FootnoteBlock = {
    type: "footnote_block",
    attrs: { id },
    content: [emptyParagraph()],
  };
  // 안에 든 각주보다 먼저 놓는다. 여기 있으면 `readNodes` 가 보통 요소로 읽는다.
  context.chapter.footnotes.set(id, footnote);
  const [first, ...rest] = readBlocks([element], { ...context, marks: [], align: undefined });
  if (first !== undefined) {
    footnote.content = [first, ...rest];
  }
}

const SCRIPT = inline(skip, "script-removed");

/** SVG 는 이미지와 글만 꺼낸다. 표지를 `<svg><image/></svg>` 로 감싼 책이 많다. */
const DRAWING_RULES: ReadonlyMap<string, Rule> = new Map([
  [
    "svg",
    inline((element, context) => {
      const { blocks } = context.flow;
      const before = blocks.length;
      readInline(element, context);
      if (!blocks.slice(before).some(({ type }) => type === "image")) {
        warn("drawing-removed", context, blocks[before]);
      }
    }),
  ],
  ["image", inline(readImage)],
  ["text", block(readBlock)],
  ["script", SCRIPT],
  ...["title", "desc", "style", "metadata"].map((name) => [name, inline(skip)] as const),
]);

const each = (names: string, rule: Rule) =>
  names.split(" ").map((name): [string, Rule] => [name, rule]);

/** XHTML 요소를 읽는 법. 여기 없는 요소는 `UNKNOWN` 이다. */
const RULES: ReadonlyMap<string, Rule> = new Map([
  // 서식과 배치만 담는 요소. 거의 모든 책에 있어 경고하지 않는다.
  ...each(
    "html body div section article main header footer nav aside address center hgroup li noscript",
    block(readBlock),
  ),
  ...each(
    "rb rt rp rbc rtc span font small big abbr acronym time data bdi bdo label code kbd samp tt var wbr picture map",
    inline(readInline),
  ),
  ...each("p figcaption", block(readLine)),
  ["h1", heading(1)],
  ["h2", heading(2)],
  ["h3", heading(3)],
  ...each("h4 h5 h6", heading(3, "structure-lowered")),
  ...each("b strong", marked("bold")),
  ...each("i em cite dfn", marked("italic")),
  ...each("u ins", marked("underline")),
  ...each("s strike del", marked("strikethrough")),
  ["a", inline(readAnchor)],
  ["ruby", inline(readRuby)],
  ["sup", marked("superscript")],
  ["sub", marked("subscript")],
  ...each("q mark", inline(readInline, "formatting-removed")),
  [
    "br",
    inline((_, { flow, ruby }) => {
      if (ruby === undefined) {
        flow.pieces.push("break");
      }
    }),
  ],
  ["hr", block((_, context) => emit({ type: "horizontal_rule" }, context))],
  ["blockquote", block(readQuote)],
  ...each("ul ol menu", block(readList)),
  ["figure", block(readFigure)],
  ["img", inline(readImage)],
  [
    "pre",
    block(
      (element, context) => readLine(element, { ...context, keepsWhitespace: true }),
      "structure-lowered",
    ),
  ],
  ...each("dl details dialog form fieldset legend option", block(readBlock, "structure-lowered")),
  ...each("dt dd summary", block(readBlock)),
  ["table", block(readBlock, "table-lowered")],
  ...each("caption thead tbody tfoot tr td th", block(readBlock)),
  ...each("audio video iframe object embed canvas", inline(readInline, "media-removed")),
  ["head", inline(readHead)],
  ["script", SCRIPT],
  ...each("style link meta source track param col colgroup area", inline(skip)),
]);

const UNKNOWN = inline(readInline, "structure-lowered");

function ruleOf({ ns, name }: XmlElement): Rule {
  if (ns === NS.svg) {
    return DRAWING_RULES.get(name) ?? inline(readInline);
  }
  if (ns === MATHML) {
    return name === "math" ? inline(readInline, "drawing-removed") : inline(readInline);
  }
  // `xmlns` 를 빠뜨린 오래된 책도 읽는다.
  return (ns === NS.xhtml || ns === "" ? RULES.get(name) : undefined) ?? UNKNOWN;
}

function readNodes(nodes: readonly XmlNode[], context: Context): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      addText(node.text, context);
    } else if (node.kind === "element") {
      const id = context.chapter.footnoteIds.get(node);
      if (id === undefined || context.chapter.footnotes.has(id)) {
        readElement(node, context);
      } else {
        readFootnote(node, id, context);
      }
    }
  }
}

function readElement(element: XmlElement, context: Context): void {
  const { isBlock, mark, warning, read } = ruleOf(element);
  if (isBlock) {
    flush(context);
  }
  if (warning !== undefined) {
    warn(warning, context);
  }
  if (hasEventHandler(element)) {
    warn("script-removed", context);
  }
  // `<b style="font-weight: normal">` 은 굵지 않다.
  const styled = withStyles(element, mark === undefined ? context : withMark(context, mark));
  read(element, withoutReferenceScript(element, styled, context));
}

const MATHML = "http://www.w3.org/1998/Math/MathML";

/** 따로 쌓이는 블록들. 인용, 목록 항목, 각주의 안쪽이다. */
function readBlocks(nodes: readonly XmlNode[], context: Context): Block[] {
  const inner: Context = { ...context, flow: newFlow(), heading: undefined, ruby: undefined };
  readNodes(nodes, inner);
  flush(inner);
  passWarnings(inner, context);
  return inner.flow.blocks;
}
