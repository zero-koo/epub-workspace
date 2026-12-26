import { attributeOf, type XmlElement } from "@epub/xml";
import type { Block, ChapterDoc, FootnoteBlock, ListItem, Mark } from "./document.js";
import type { FootnoteIndex } from "./importFootnotes.js";
import { isInvisible, type Piece, type Ruby, toInlines } from "./inlines.js";
import { isBlank, PRESERVING } from "./whitespace.js";

export type ImportWarningCode =
  /** 스크립트나 이벤트 속성을 뺐다. */
  | "script-removed"
  /** 소리, 영상, 끼워 넣은 문서를 뺐다. 대신 보이는 글은 남긴다. */
  | "media-removed"
  /** 책 밖의 이미지나 주소가 없는 이미지를 뺐다. 대체 텍스트는 본문에 남긴다. */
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
  /** 위 첨자처럼 문서가 나타낼 수 없는 글자 서식을 뺐다. */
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
  /** 아직 자리를 모르는 경고. 다음에 생기는 블록이 자리다. */
  unplaced: ImportWarningCode[];
}

/** 블록이 쌓이는 곳. `pieces` 는 아직 블록이 되지 않은 글자다. */
export interface Flow {
  readonly blocks: Block[];
  pieces: Piece[];
}

/** 바깥 요소들이 안쪽 글자에 정해 주는 것. */
export interface Context {
  readonly chapter: Chapter;
  readonly flow: Flow;
  readonly marks: readonly Mark[];
  readonly keepsWhitespace: boolean;
  readonly heading: 1 | 2 | 3 | undefined;
  readonly ruby: Ruby | undefined;
}

/** 모인 글자를 블록 하나로 만든다. 들여쓰기뿐이면 버린다. */
export function flush(context: Context, { isLine = false } = {}): void {
  const { flow, heading } = context;
  const { pieces } = flow;
  flow.pieces = [];
  if (isLine || !isInvisible(pieces)) {
    const content = toInlines(pieces);
    emit(
      heading === undefined
        ? { type: "paragraph", content }
        : { type: "heading", attrs: { level: heading }, content },
      context,
    );
  }
}

export function emit(block: Block, { chapter, flow }: Context): void {
  flow.blocks.push(block);
  for (const code of chapter.unplaced) {
    const warning = chapter.warnings.get(code);
    if (warning !== undefined) {
      warning.block = block;
    }
  }
  chapter.unplaced = [];
}

export function addText(text: string, { flow, marks, keepsWhitespace, ruby }: Context): void {
  if (ruby !== undefined && text !== "" && (keepsWhitespace || !isBlank(text))) {
    ruby.hasBase = true;
  }
  flow.pieces.push({ text, marks, keepsWhitespace, ruby });
}

const EVENT = /^on/iu;
const IMPORTANT = /\s*!important$/u;
const BOLD = /^(?:bold|bolder|[6-9]\d\d|1000)$/u;
const ITALIC = /^(?:italic|oblique)/u;

/** 요소의 속성이 안쪽에 정하는 것. 클래스는 스타일시트를 읽지 않으므로 모른다. */
export function enter(element: XmlElement, context: Context): Context {
  if (element.attributes.some(({ ns, name }) => ns === "" && EVENT.test(name))) {
    warn("script-removed", context);
  }
  const style = attributeOf(element, "style");
  if (style === undefined) {
    return context;
  }
  let inner = context;
  for (const declaration of style.toLowerCase().split(";")) {
    const [property = "", value = ""] = declaration.split(":").map((part) => part.trim());
    inner = withStyle(property, value.replace(IMPORTANT, ""), inner);
  }
  return inner;
}

function withStyle(property: string, value: string, context: Context): Context {
  switch (property) {
    case "white-space":
      return { ...context, keepsWhitespace: PRESERVING.has(value) };
    case "font-weight":
      return BOLD.test(value)
        ? withMark(context, { type: "bold" })
        : withoutMarks(context, ["bold"]);
    case "font-style":
      return ITALIC.test(value)
        ? withMark(context, { type: "italic" })
        : withoutMarks(context, ["italic"]);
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

/** 같은 마크를 바꿔 단다. 링크와 각주는 서로를 밀어낸다. */
export function withMark(context: Context, mark: Mark): Context {
  const isAnchor = mark.type === "link" || mark.type === "footnote";
  const { marks } = withoutMarks(context, isAnchor ? ["link", "footnote"] : [mark.type]);
  return { ...context, marks: [...marks, mark] };
}

const withoutMarks = (context: Context, types: readonly Mark["type"][]): Context => ({
  ...context,
  marks: context.marks.filter(({ type }) => !types.includes(type)),
});

/** 코드마다 처음 한 번만 자리를 적고 나머지는 센다. 링크가 수천 개인 챕터도 경고는 하나다. */
export function warn(code: ImportWarningCode, { chapter }: Context, block?: Placeable): void {
  const seen = chapter.warnings.get(code);
  if (seen !== undefined) {
    seen.count += 1;
    return;
  }
  chapter.warnings.set(code, { count: 1, ...(block === undefined ? {} : { block }) });
  if (block === undefined) {
    chapter.unplaced.push(code);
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
    path: paths.get(block) ?? [],
    count,
  }));
}
