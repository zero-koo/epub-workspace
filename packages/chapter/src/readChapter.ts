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
import type { Block, ChapterDoc, FootnoteBlock, Inline, ListItem } from "./document.js";
import { writableHref } from "./href.js";
import {
  addText,
  type Chapter,
  type Context,
  emit,
  enter,
  flush,
  type ImportWarning,
  type ImportWarningCode,
  placeWarnings,
  warn,
  withMark,
} from "./importContext.js";
import { findFootnotes, footnoteIdOf, hasRole, isInsideBook } from "./importFootnotes.js";
import type { Ruby } from "./inlines.js";
import { normalize } from "./normalize.js";
import { MAX_LIST_START, validateShape } from "./validateShape.js";
import { collapse, isBlank } from "./whitespace.js";

export interface ImportedChapter {
  doc: ChapterDoc;
  /** `<title>` 의 글. 없거나 비었으면 `undefined` 다. */
  title: string | undefined;
  warnings: ImportWarning[];
}

/**
 * EPUB 의 XHTML 파일을 챕터 문서로 읽는다. `writeChapter` 의 짝이다.
 *
 * 스키마 밖의 마크업은 글자를 남기고 낮추며 경고를 준다. 규칙은 docs/ARCHITECTURE.md §7.2 에 있다. `image.src` 는 XHTML 에 적힌
 * 그대로라 부르는 쪽이 에셋 id 로 바꾼다. XML 이 깨졌으면 `XmlError`, 상한을 넘으면 `ChapterError` 를 던진다.
 */
export function readChapter(
  source: string,
  { xml }: { xml: Pick<XmlAdapter, "parseXML"> },
): ImportedChapter {
  const root = xml.parseXML(source);
  const chapter: Chapter = {
    ...findFootnotes(root),
    title: undefined,
    footnotes: new Map(),
    warnings: new Map(),
    unplaced: [],
  };
  const page: Context = {
    chapter,
    flow: { blocks: [], pieces: [] },
    marks: [],
    keepsWhitespace: false,
    heading: undefined,
    ruby: undefined,
  };
  const [first = emptyParagraph(), ...rest] = readBlocks([root], page);
  // `<rt>` 처럼 글만 읽는 곳에 있던 각주. 가리키는 표시가 있을 수 있어 빠뜨리지 않는다.
  for (const [element, id] of chapter.footnoteIds) {
    if (!chapter.footnotes.has(id)) {
      readFootnote(element, id, page);
    }
  }
  const doc: ChapterDoc = { type: "doc", content: [first, ...rest, ...chapter.footnotes.values()] };
  return {
    doc: validateShape(normalize(doc)),
    title: chapter.title,
    warnings: placeWarnings(chapter, doc),
  };
}

const emptyParagraph = (): Block & { type: "paragraph" } => ({ type: "paragraph" });

type Rule = (element: XmlElement, context: Context) => void;

const readInline: Rule = (element, context) => readNodes(element.children, context);

const readBlock: Rule = (element, context) => {
  flush(context);
  readInline(element, context);
  flush(context);
};

/** `<p>` 처럼 비어 있어도 한 줄인 것. */
const readLine: Rule = (element, context) => {
  flush(context);
  const { blocks } = context.flow;
  const before = blocks.length;
  readInline(element, context);
  flush(context, { isLine: blocks.length === before });
  // 캡션의 문단은 줄바꿈으로 이을 수 있다.
  if (blocks.length > before + 1 && element.name !== "figcaption") {
    warn("structure-lowered", context, blocks[before]);
  }
};

const readHeading =
  (heading: 1 | 2 | 3): Rule =>
  (element, context) =>
    readLine(element, { ...context, heading });

const readMark =
  (type: "bold" | "italic" | "underline" | "strikethrough"): Rule =>
  (element, context) =>
    readInline(element, withMark(context, { type }));

const warned =
  (code: ImportWarningCode, rule: Rule): Rule =>
  (element, context) => {
    warn(code, context);
    rule(element, context);
  };

const skip: Rule = () => undefined;

const readHead: Rule = (head, context) => {
  for (const child of childElements(head)) {
    if (child.name === "title") {
      context.chapter.title = collapse(textOf(child)).trim() || undefined;
    } else if (child.name === "script") {
      warn("script-removed", context);
    }
  }
};

const readQuote: Rule = ({ children }, context) => {
  flush(context);
  const [first, ...rest] = readBlocks(children, context);
  if (first !== undefined) {
    emit({ type: "blockquote", content: [first, ...rest] }, context);
  }
};

const readList: Rule = (list, context) => {
  flush(context);
  const items: Block[][] = [];
  for (const child of list.children) {
    if (
      child.kind === "element" &&
      child.name === "li" &&
      !context.chapter.footnoteIds.has(child)
    ) {
      items.push(readBlocks(child.children, enter(child, context)));
      continue;
    }
    // `<li>` 밖에 바로 놓인 것은 앞 항목에 붙인다.
    const strays = readBlocks([child], context);
    const last = items.at(-1);
    if (last !== undefined) {
      last.push(...strays);
    } else if (strays.length > 0) {
      items.push(strays);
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
const readFigure: Rule = ({ children }, context) => {
  flush(context);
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
    for (const warning of context.chapter.warnings.values()) {
      if (caption.some((block) => block === warning.block)) {
        warning.block = image;
      }
    }
    context.flow.blocks.push(image);
  } else {
    context.flow.blocks.push(...before, ...caption, ...after);
  }
};

/** 캡션의 문단들을 줄바꿈으로 잇는다. 목록이나 이미지가 들었으면 `undefined` 다. */
function toCaption(blocks: readonly Block[]): Inline[] | undefined {
  const line: Inline[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.type !== "paragraph" && block.type !== "heading") {
      return;
    }
    line.push(...(index > 0 ? [{ type: "hard_break" } as const] : []), ...(block.content ?? []));
  }
  return line;
}

const readImage: Rule = (element, context) => {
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
  if (!isInsideBook(address)) {
    warn("image-removed", context);
    addText(alt, context);
    return;
  }
  if (anchor !== undefined) {
    warn("link-removed", context);
  }
  flush(context);
  emit({ type: "image", attrs: { src: address, alt } }, context);
};

const readAnchor: Rule = (element, context) => {
  const href = attributeOf(element, "href");
  if (href === undefined) {
    readInline(element, context);
    return;
  }
  const isReference = hasRole(element, ["noteref"]);
  const id = footnoteIdOf(href, isReference, context.chapter.footnoteTargets);
  if (id !== undefined) {
    readInline(element, withMark(context, { type: "footnote", attrs: { id } }));
  } else if (writableHref(href) === undefined) {
    warn(isReference ? "footnote-removed" : "link-removed", context);
    readInline(element, context);
  } else {
    readInline(element, withMark(context, { type: "link", attrs: { href: href.trim() } }));
  }
};

/** 각주 번호를 위 첨자로 둔 것은 잃는 뜻이 없다. */
const readScript: Rule = (element, context) => {
  if (!(context.marks.some(({ type }) => type === "footnote") || hasReference(element, context))) {
    warn("formatting-removed", context);
  }
  readInline(element, context);
};

const hasReference = (element: XmlElement, context: Context): boolean =>
  childElements(element).some(
    (child) =>
      footnoteIdOf(
        attributeOf(child, "href") ?? "",
        hasRole(child, ["noteref"]),
        context.chapter.footnoteTargets,
      ) !== undefined || hasReference(child, context),
  );

const readRuby: Rule = (element, context) => {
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
  readonly readings: (XmlElement | XmlText)[];
}

/** 글자와 읽기가 번갈아 나오는 것, `<rb>` 가 있거나 없는 것, `<rbc>` 와 `<rtc>` 로 묶은 것을 모두 읽는다. */
function segmentsOf(element: XmlElement, { keepsWhitespace }: Context): RubySegment[] {
  let segment: RubySegment = { bases: [], readings: [] };
  const segments = [segment];
  /** `<rb>` 없이 이어지는 글자가 들어갈 곳. */
  let open: XmlNode[] | undefined;
  for (const { name, node } of rubyParts(element)) {
    const isBlankText = node.kind === "text" && isBlank(node.text);
    if (isBlankText && !keepsWhitespace && open === undefined) {
      continue;
    }
    if (name === "rt" || name === "rtc") {
      segment.readings.push(node);
      open = undefined;
      continue;
    }
    if (segment.readings.length > 0) {
      segment = { bases: [], readings: [] };
      segments.push(segment);
    }
    if (open === undefined || name === "rb") {
      open = [];
      segment.bases.push(open);
    }
    open.push(node);
    if (name === "rb") {
      open = undefined;
    }
  }
  return segments;
}

function rubyParts(ruby: XmlElement): { name: string; node: XmlElement | XmlText }[] {
  return ruby.children.flatMap((node) => {
    if (node.kind === "text") {
      return [{ name: "", node }];
    }
    // `<rp>` 의 괄호는 루비를 모르는 화면에만 보인다.
    if (node.kind !== "element" || node.name === "rp") {
      return [];
    }
    const isGroup =
      node.name === "rbc" ||
      (node.name === "rtc" && childElements(node).some(({ name }) => name === "rt"));
    return isGroup ? rubyParts(node) : [{ name: node.name, node }];
  });
}

function readingOf(node: XmlElement | XmlText, context: Context): string {
  const isKept = node.kind === "element" && enter(node, context).keepsWhitespace;
  return isKept ? textOf(node) : collapse(textOf(node)).replaceAll(/^ | $/gu, "");
}

function readFootnote(element: XmlElement, id: string, context: Context): void {
  const footnote: FootnoteBlock = {
    type: "footnote_block",
    attrs: { id },
    content: [emptyParagraph()],
  };
  // 안에 든 각주보다 먼저 놓는다.
  context.chapter.footnotes.set(id, footnote);
  const [first, ...rest] = readBlocks(
    element.children,
    enter(element, { ...context, marks: [], ruby: undefined }),
  );
  if (first !== undefined) {
    footnote.content = [first, ...rest];
  }
}

/** SVG 는 이미지와 글만 꺼낸다. 표지를 `<svg><image/></svg>` 로 감싼 책이 많다. */
const readDrawing: Rule = (element, context) => {
  if (element.name === "svg" && !hasDrawnImage(element)) {
    warn("drawing-removed", context);
  }
  (DRAWING_RULES.get(element.name) ?? readInline)(element, context);
};

const hasDrawnImage = (element: XmlElement): boolean =>
  childElements(element).some((child) => child.name === "image" || hasDrawnImage(child));

const readScripting = warned("script-removed", skip);

const DRAWING_RULES: ReadonlyMap<string, Rule> = new Map([
  ["image", readImage],
  ["text", readBlock],
  ["script", readScripting],
  ...["title", "desc", "style", "metadata"].map((name) => [name, skip] as const),
]);

const readEach = (names: string, rule: Rule) =>
  names.split(" ").map((name): [string, Rule] => [name, rule]);

/** XHTML 요소를 읽는 법. 여기 없는 요소는 `structure-lowered` 다. */
const RULES: ReadonlyMap<string, Rule> = new Map([
  // 서식과 배치만 담는 요소. 거의 모든 책에 있어 경고하지 않는다.
  ...readEach(
    "html body div section article main header footer nav aside address center hgroup li noscript",
    readBlock,
  ),
  ...readEach(
    "rb rt rp rbc rtc span font small big abbr acronym time data bdi bdo label code kbd samp tt var wbr picture map",
    readInline,
  ),
  ["p", readLine],
  ["figcaption", readLine],
  ["h1", readHeading(1)],
  ["h2", readHeading(2)],
  ["h3", readHeading(3)],
  ...readEach("h4 h5 h6", warned("structure-lowered", readHeading(3))),
  ...readEach("b strong", readMark("bold")),
  ...readEach("i em cite dfn", readMark("italic")),
  ...readEach("u ins", readMark("underline")),
  ...readEach("s strike del", readMark("strikethrough")),
  ["a", readAnchor],
  ["ruby", readRuby],
  ...readEach("sub sup", readScript),
  ...readEach("q mark", warned("formatting-removed", readInline)),
  [
    "br",
    (_, { flow, ruby }) => {
      if (ruby === undefined) {
        flow.pieces.push("break");
      }
    },
  ],
  [
    "hr",
    (_, context) => {
      flush(context);
      emit({ type: "horizontal_rule" }, context);
    },
  ],
  ["blockquote", readQuote],
  ...readEach("ul ol menu", readList),
  ["figure", readFigure],
  ["img", readImage],
  [
    "pre",
    warned("structure-lowered", (element, context) =>
      readLine(element, { ...context, keepsWhitespace: true }),
    ),
  ],
  ...readEach("dl details", warned("structure-lowered", readBlock)),
  ...readEach("dt dd summary", readBlock),
  ["table", warned("table-lowered", readBlock)],
  ...readEach("caption thead tbody tfoot tr td th", readBlock),
  ...readEach("audio video iframe object embed canvas", warned("media-removed", readInline)),
  ["head", readHead],
  ["script", readScripting],
  ...readEach("style link meta title source track param col colgroup area", skip),
]);

function readNodes(nodes: readonly XmlNode[], context: Context): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      addText(node.text, context);
    } else if (node.kind === "element") {
      const id = context.chapter.footnoteIds.get(node);
      if (id === undefined) {
        ruleOf(node)(node, enter(node, context));
      } else {
        readFootnote(node, id, context);
      }
    }
  }
}

function ruleOf({ ns, name }: XmlElement): Rule {
  if (ns === NS.svg) {
    return readDrawing;
  }
  if (ns === MATHML) {
    return name === "math" ? warned("drawing-removed", readInline) : readInline;
  }
  // `xmlns` 를 빠뜨린 오래된 책도 읽는다.
  const rule = ns === NS.xhtml || ns === "" ? RULES.get(name) : undefined;
  return rule ?? warned("structure-lowered", readInline);
}

const MATHML = "http://www.w3.org/1998/Math/MathML";

/** 따로 쌓이는 블록들. 인용, 목록 항목, 각주의 안쪽이다. */
function readBlocks(nodes: readonly XmlNode[], context: Context): Block[] {
  const inner: Context = {
    ...context,
    flow: { blocks: [], pieces: [] },
    heading: undefined,
    ruby: undefined,
  };
  readNodes(nodes, inner);
  flush(inner);
  return inner.flow.blocks;
}
