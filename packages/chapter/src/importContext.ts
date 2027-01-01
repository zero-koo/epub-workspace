import { attributeOf, type XmlElement } from "@epub/xml";
import { ALIGN_CLASSES, alignFrom } from "./align.js";
import type { Align, Block, ChapterDoc, FootnoteBlock, ListItem, Mark } from "./document.js";
import { ChapterError } from "./error.js";
import type { FootnoteIndex } from "./importFootnotes.js";
import { isInvisible, isRubyBase, type Piece, type Ruby, toInlines } from "./inlines.js";
import { MAX_BYTES } from "./validateShape.js";
import { PRESERVING } from "./whitespace.js";

export type ImportWarningCode =
  /** 스크립트나 이벤트 속성을 뺐다. */
  | "script-removed"
  /** 소리, 영상, 끼워 넣은 문서를 뺐다. 대신 보이는 글은 남긴다. */
  | "media-removed"
  /** 책 밖의 이미지, 책에 없는 이미지, 주소가 없는 이미지를 뺐다. 대체 텍스트는 본문에 남긴다. */
  | "image-removed"
  /** SVG 나 MathML 로 그린 것을 뺐다. 그 안의 글과 이미지는 남긴다. */
  | "drawing-removed"
  /** 책 안이나 쓸 수 없는 주소를 가리키는 링크를 뺐다. */
  | "link-removed"
  /** 각주 블록이 이 챕터에 없는 참조 표시를 보통 글자로 바꿨다. */
  | "footnote-removed"
  /** 표의 칸을 문단으로 풀었다. */
  | "table-lowered"
  /** 문서가 나타낼 수 없는 구조를 문단으로 낮췄다. */
  | "structure-lowered"
  /** 형광펜처럼 문서가 나타낼 수 없는 글자 서식을 뺐다. */
  | "formatting-removed";

/** 챕터마다 코드 하나에 많아야 한 건이다. 원고 글자를 담지 않는다. */
export interface ImportWarning {
  code: ImportWarningCode;
  /** 처음 나온 블록까지 `content` 를 따라간 번호. `ChapterError` 의 것과 같다. */
  path: readonly number[];
  /** 챕터 안에서 이 일이 일어난 횟수. */
  count: number;
}

type Placeable = Block | FootnoteBlock;

/** 파일 하나를 읽는 동안 모으는 것. */
export interface Chapter extends FootnoteIndex {
  title: string | undefined;
  /** 본문의 어디에 있었든 문서의 끝으로 모은다. */
  readonly footnotes: Map<string, FootnoteBlock>;
  readonly warnings: Map<ImportWarningCode, { count: number; block?: Placeable }>;
  readonly fileName: string;
  readonly imageSrc: (address: string) => string | undefined;
  readonly styleOf: (element: XmlElement) => string;
  /** 글자 조각마다 되풀이해 적은 주소와 읽기의 길이. */
  markSize: number;
}

/** 블록이 쌓이는 곳. `pieces` 는 아직 블록이 되지 않은 글자다. */
export interface Flow {
  readonly blocks: Block[];
  pieces: Piece[];
  /** 아직 자리를 모르는 경고. 여기에 다음으로 생기는 블록이 자리다. */
  unplaced: ImportWarningCode[];
}

export const newFlow = (): Flow => ({ blocks: [], pieces: [], unplaced: [] });

/** `push(...items)` 는 항목이 십만 개를 넘으면 호출 스택을 넘긴다. */
export function append<Item>(target: Item[], items: readonly Item[]): void {
  for (const item of items) {
    target.push(item);
  }
}

/** 바깥 요소들이 안쪽 글자에 정해 주는 것. */
export interface Context {
  readonly chapter: Chapter;
  readonly flow: Flow;
  readonly marks: readonly Mark[];
  readonly keepsWhitespace: boolean;
  readonly heading: 1 | 2 | 3 | undefined;
  readonly align: Align | undefined;
  readonly ruby: Ruby | undefined;
}

/** 모인 글자를 블록 하나로 만든다. 들여쓰기뿐이면 버린다. */
export function flush(context: Context, { isLine = false } = {}): void {
  const { flow, heading, align } = context;
  const { pieces } = flow;
  flow.pieces = [];
  if (isLine || !isInvisible(pieces)) {
    const content = toInlines(pieces);
    const attrs = align === undefined ? {} : { align };
    emit(
      heading === undefined
        ? { type: "paragraph", ...(align !== undefined && { attrs }), content }
        : { type: "heading", attrs: { level: heading, ...attrs }, content },
      context,
    );
  }
}

export function emit(block: Block, { chapter, flow }: Context): void {
  flow.blocks.push(block);
  placeAt(block, flow.unplaced, chapter);
  flow.unplaced = [];
}

function placeAt(block: Block, codes: readonly ImportWarningCode[], { warnings }: Chapter): void {
  for (const code of codes) {
    const warning = warnings.get(code);
    if (warning !== undefined) {
      warning.block = block;
    }
  }
}

/** 안쪽에서 자리를 찾지 못한 경고를 마지막 블록에 붙이고, 블록이 없으면 바깥으로 넘긴다. */
export function passWarnings({ chapter, flow }: Context, outer: Context): void {
  const last = flow.blocks.at(-1);
  if (last === undefined) {
    append(outer.flow.unplaced, flow.unplaced);
  } else {
    placeAt(last, flow.unplaced, chapter);
  }
}

/** 글만 꺼내고 버릴 블록에 붙은 경고를 다시 자리 없는 것으로 돌린다. */
export function release(blocks: readonly Block[], { chapter, flow }: Context): void {
  const released = new Set<unknown>(blocks);
  for (const [code, warning] of chapter.warnings) {
    if (released.has(warning.block)) {
      flow.unplaced.push(code);
    }
  }
}

/** 긴 주소나 읽기 하나가 조각 수천 개에 붙으면 작은 파일도 끝없이 커진다. 다 만든 뒤에 크기를 보면 늦다. */
const MAX_MARK_SIZE = 4 * MAX_BYTES;

export function addText(text: string, context: Context): void {
  if (text === "") {
    return;
  }
  const { chapter, flow, marks, keepsWhitespace, ruby } = context;
  const last = flow.pieces.at(-1);
  if (last === undefined || last === "break" || last.marks !== marks || last.ruby !== ruby) {
    chapter.markSize += JSON.stringify(marks).length + (ruby?.reading.length ?? 0);
  }
  if (chapter.markSize > MAX_MARK_SIZE) {
    throw new ChapterError("body-too-large");
  }
  const piece = { text, marks, keepsWhitespace, ruby };
  if (ruby !== undefined && isRubyBase(piece)) {
    ruby.hasBase = true;
  }
  flow.pieces.push(piece);
}

const EVENT = /^on/iu;

export const hasEventHandler = (element: XmlElement) =>
  element.attributes.some(({ ns, name }) => ns === "" && EVENT.test(name));

const BOLD = /^(?:bold|bolder|[6-9]\d\d|1000)$/u;
const NOT_BOLD = /^(?:normal|lighter|[1-5]\d\d)$/u;
const ITALIC = /^(?:italic|oblique)/u;

/** `align` 속성이 안의 글을 맞추는 요소. 표와 이미지의 `align` 은 그것이 놓이는 자리다. */
const ALIGNABLE: ReadonlySet<string> = new Set("p div h1 h2 h3 h4 h5 h6 td th".split(" "));
const INLINE: ReadonlySet<string> = new Set(
  "a abbr b big cite code del dfn em font i ins kbd mark q s samp small span strike strong sub sup tt u var".split(
    " ",
  ),
);
const SPACES = /\s+/u;
const CLASS_ALIGNS: ReadonlyMap<string, string> = new Map(
  Object.entries(ALIGN_CLASSES).map(([align, name]) => [name, align]),
);

/** `writeChapter` 가 적은 클래스. 다른 클래스의 뜻은 스타일시트를 읽은 쪽이 `styleOf` 로 준다. */
const writtenAlign = (element: XmlElement): string | undefined =>
  (attributeOf(element, "class") ?? "")
    .split(SPACES)
    .map((name) => CLASS_ALIGNS.get(name))
    .find((align) => align !== undefined);

/** 요소의 속성, 스타일시트, `style` 이 안쪽 글자에 정하는 것. 뒤의 것이 이긴다. */
export function withStyles(element: XmlElement, context: Context): Context {
  const attribute = ALIGNABLE.has(element.name) ? attributeOf(element, "align") : undefined;
  const align = element.name === "center" ? "center" : attribute;
  const own = writtenAlign(element);
  return [
    ...(align === undefined ? [] : [`text-align:${align}`]),
    context.chapter.styleOf(element),
    ...(own === undefined ? [] : [`text-align:${own}`]),
    attributeOf(element, "style") ?? "",
  ].reduce(
    (inner, declarations) => withDeclarations(declarations, inner, INLINE.has(element.name)),
    context,
  );
}

function withDeclarations(declarations: string, context: Context, isInline: boolean): Context {
  let inner = context;
  for (const declaration of declarations.toLowerCase().split(";")) {
    const [property = "", value = ""] = declaration.split(":");
    // `!important` 를 뗀다.
    const [setting = ""] = value.split("!");
    // 표의 칸 같은 블록의 `vertical-align` 은 그 안의 글자를 올리거나 내리지 않는다.
    if (isInline || property.trim() !== "vertical-align") {
      inner = withStyle(property.trim(), setting.trim(), inner);
    }
  }
  return inner;
}

function withStyle(property: string, value: string, context: Context): Context {
  switch (property) {
    case "white-space":
      return { ...context, keepsWhitespace: PRESERVING.has(value) };
    case "text-align": {
      const align = alignFrom(value);
      return align === undefined ? context : { ...context, align: align ?? undefined };
    }
    case "vertical-align":
      if (value === "super") {
        return withMark(context, { type: "superscript" });
      }
      return value === "sub" ? withMark(context, { type: "subscript" }) : context;
    case "font-weight":
      return toggled("bold", context, { isOn: BOLD.test(value), isOff: NOT_BOLD.test(value) });
    case "font-style":
      return toggled("italic", context, { isOn: ITALIC.test(value), isOff: value === "normal" });
    case "text-decoration":
    case "text-decoration-line": {
      const underlined = value.includes("underline")
        ? withMark(context, { type: "underline" })
        : context;
      return value.includes("line-through")
        ? withMark(underlined, { type: "strikethrough" })
        : underlined;
    }
    default:
      return context;
  }
}

export const SCRIPTS = ["superscript", "subscript"] as const satisfies readonly Mark["type"][];

function toggled(
  type: "bold" | "italic",
  context: Context,
  { isOn, isOff }: { isOn: boolean; isOff: boolean },
): Context {
  if (isOn) {
    return withMark(context, { type });
  }
  return isOff ? withoutMarks(context, [type]) : context;
}

/** 새 마크를 달 때 떼는 마크. 적지 않은 것은 저만 뗀다. */
const REPLACED: Partial<Record<Mark["type"], readonly Mark["type"][]>> = {
  link: ["link", "footnote"],
  footnote: ["link", "footnote", ...SCRIPTS],
  superscript: SCRIPTS,
  subscript: SCRIPTS,
};

/** 같은 마크를 바꿔 단다. 각주의 참조 표시에는 첨자를 달지 않는다. */
export function withMark(context: Context, mark: Mark): Context {
  const isScript = mark.type === "superscript" || mark.type === "subscript";
  if (isScript && context.marks.some(({ type }) => type === "footnote")) {
    return context;
  }
  const { marks } = withoutMarks(context, REPLACED[mark.type] ?? [mark.type]);
  return { ...context, marks: [...marks, mark] };
}

export const withoutMarks = (context: Context, types: readonly Mark["type"][]): Context => ({
  ...context,
  marks: context.marks.filter(({ type }) => !types.includes(type)),
});

/** 코드마다 처음 한 번만 자리를 적고 나머지는 센다. 링크가 수천 개인 챕터도 경고는 하나다. */
export function warn(code: ImportWarningCode, { chapter, flow }: Context, block?: Placeable): void {
  const seen = chapter.warnings.get(code);
  if (seen !== undefined) {
    seen.count += 1;
    return;
  }
  chapter.warnings.set(code, { count: 1, ...(block === undefined ? {} : { block }) });
  if (block === undefined) {
    flow.unplaced.push(code);
  }
}

export function placeWarnings({ warnings }: Chapter, doc: ChapterDoc): ImportWarning[] {
  const paths = new Map<unknown, readonly number[]>();
  const visit = (nodes: readonly (Placeable | ListItem)[], path: readonly number[]) => {
    for (const [index, node] of nodes.entries()) {
      const at = [...path, index];
      paths.set(node, at);
      if (
        node.type !== "image" &&
        node.type !== "paragraph" &&
        node.type !== "heading" &&
        "content" in node
      ) {
        visit(node.content, at);
      }
    }
  };
  visit(doc.content, []);
  return Array.from(warnings, ([code, { count, block }]) => ({
    code,
    // 블록이 하나도 없던 파일에는 빈 문단이 하나 생긴다.
    path: paths.get(block) ?? [0],
    count,
  }));
}
