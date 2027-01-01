import { isAlign } from "./align.js";
import type { Block, ChapterDoc, ChapterNode, Mark, Text } from "./document.js";
import { ChapterError } from "./error.js";

// 상한은 docs/REQUIREMENTS.md §7.2 의 「챕터 문서」다. 서로 다른 이미지 수는 에셋을 조회하는 쪽이 센다.
export const MAX_BYTES = 1_000_000;
const MAX_CHARACTERS = 250_000;
/** `doc` 이 1 이고 텍스트까지 센다. */
const MAX_DEPTH = 32;

/** `<ol start>` 를 리더 앱이 담는 32비트 정수. */
export const MAX_LIST_START = 2_147_483_647;

/** 버리는 키. 스키마 밖의 다른 키는 거절한다. */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const LONE_SURROGATE = /\p{Surrogate}/u;
/** XML 1.0 의 `Char` 가 아닌 글자. EPUB 에 적을 방법이 없다. */
export const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const LINK = /^(?:https?:|mailto:)/u;
/** 그대로 XHTML 의 `id` 와 주소의 `#` 뒤에 쓸 수 있다. */
export const FOOTNOTE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u;

type NodeType = ChapterNode["type"];
type AttrRule = (value: unknown) => boolean;

const isFilled: AttrRule = (value) => typeof value === "string" && value !== "";
const isFootnoteId: AttrRule = (value) => typeof value === "string" && FOOTNOTE_ID.test(value);

const BLOCKS: Record<Block["type"], true> = {
  paragraph: true,
  heading: true,
  horizontal_rule: true,
  blockquote: true,
  ordered_list: true,
  bullet_list: true,
  image: true,
};
const isBlock = (type: NodeType) => Object.hasOwn(BLOCKS, type);

type ContentRule = (types: readonly NodeType[]) => boolean;

const nothing: ContentRule = (types) => types.length === 0;
const inlines: ContentRule = (types) =>
  types.every((type) => type === "text" || type === "hard_break");
const blocks: ContentRule = (types) => types.length > 0 && types.every(isBlock);
const listItems: ContentRule = (types) =>
  types.length > 0 && types.every((type) => type === "list_item");
const paragraphThenBlocks: ContentRule = ([first, ...rest]) =>
  first === "paragraph" && rest.every(isBlock);
const blocksThenFootnotes: ContentRule = (types) => {
  const firstFootnote = types.indexOf("footnote_block");
  const end = firstFootnote === -1 ? types.length : firstFootnote;
  return blocks(types.slice(0, end)) && types.slice(end).every((type) => type === "footnote_block");
};

interface NodeRule {
  attrs?: Record<string, AttrRule>;
  /** 없어도 되는 속성. ProseMirror 는 정하지 않은 것을 `null` 로 적으므로 받아서 뺀다. */
  optional?: Record<string, AttrRule>;
  content: ContentRule;
}

const NODES: Record<Exclude<NodeType, "text">, NodeRule> = {
  doc: { content: blocksThenFootnotes },
  paragraph: { optional: { align: isAlign }, content: inlines },
  heading: {
    attrs: { level: (value) => [1, 2, 3].includes(value as number) },
    optional: { align: isAlign },
    content: inlines,
  },
  hard_break: { content: nothing },
  horizontal_rule: { content: nothing },
  blockquote: { content: blocks },
  ordered_list: {
    attrs: {
      start: (value) =>
        Number.isInteger(value) &&
        (value as number) >= -MAX_LIST_START - 1 &&
        (value as number) <= MAX_LIST_START,
    },
    content: listItems,
  },
  bullet_list: { content: listItems },
  list_item: { content: paragraphThenBlocks },
  image: {
    attrs: { src: isFilled, alt: (value) => typeof value === "string" },
    content: inlines,
  },
  footnote_block: { attrs: { id: isFootnoteId }, content: blocks },
};

const MARKS: Record<Mark["type"], Record<string, AttrRule>> = {
  bold: {},
  italic: {},
  underline: {},
  strikethrough: {},
  superscript: {},
  subscript: {},
  ruby: { reading: isFilled },
  // 스킴은 따로 본다. 다른 잘못과 구별되는 코드를 준다.
  link: { href: (value) => typeof value === "string" },
  footnote: { id: isFootnoteId },
};

/**
 * 한 글자에 함께 붙을 수 없는 마크. 링크와 각주는 둘 다 `<a>` 가 되고 `<a>` 안에는 `<a>` 를 넣을 수 없다. 각주의 참조 표시는
 * 편집기가 늘 위첨자로 보인다.
 */
const CONFLICTS: readonly (readonly [Mark["type"], Mark["type"]])[] = [
  ["link", "footnote"],
  ["superscript", "subscript"],
  ["footnote", "superscript"],
  ["footnote", "subscript"],
];

const hasKey = <T extends object>(table: T, key: unknown): key is keyof T =>
  typeof key === "string" && Object.hasOwn(table, key);

/** 문서를 따라가며 모은 것. 각주의 짝과 글자 수는 끝까지 봐야 안다. */
interface Found {
  characters: number;
  footnotes: Set<string>;
  references: { id: string; path: readonly number[] }[];
}

type Fields = Record<string, unknown>;

/** 편집기가 보낸 문자열을 `validateShape` 로 검사한다. 너무 큰 본문은 풀지 않는다. */
export function parseChapter(json: string): ChapterDoc {
  checkSize(json);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    // biome-ignore lint/style/useErrorCause: SyntaxError 의 메시지에 원고 조각이 들어 있다
    throw new ChapterError("invalid-json");
  }
  return validateShape(value);
}

/**
 * 믿을 수 없는 값을 챕터 문서로 읽는다(docs/ARCHITECTURE.md §9.3 의 A 단계). 문서가 아니면 `ChapterError` 를 던진다.
 *
 * 받은 값을 돌려주지 않고 아는 키만 옮겨 새로 만든다. 저장할 때는 받은 것이 아니라 돌려받은 문서를 쓴다.
 */
export function validateShape(value: unknown): ChapterDoc {
  const found: Found = { characters: 0, footnotes: new Set(), references: [] };
  const doc = readNode(value, [], found);
  if (doc?.type !== "doc") {
    throw new ChapterError("invalid-content");
  }
  if (found.characters > MAX_CHARACTERS) {
    throw new ChapterError("text-too-long");
  }
  const orphan = found.references.find(({ id }) => !found.footnotes.has(id));
  if (orphan !== undefined) {
    throw new ChapterError("footnote-not-found", orphan.path);
  }
  checkSize(JSON.stringify(doc));
  return doc;
}

function checkSize(json: string): void {
  // UTF-8 은 UTF-16 단위보다 짧아지지 않는다. 터무니없이 긴 것은 인코딩하지 않고 거절한다.
  if (json.length > MAX_BYTES || new TextEncoder().encode(json).length > MAX_BYTES) {
    throw new ChapterError("body-too-large");
  }
}

/** 재귀하지만 깊이를 먼저 봐서 호출 스택을 넘기지 않는다. 글자가 남지 않은 텍스트면 `undefined` 다. */
function readNode(value: unknown, path: readonly number[], found: Found): ChapterNode | undefined {
  if (path.length >= MAX_DEPTH) {
    throw new ChapterError("too-deep", path);
  }
  const { type, ...rest } = readFields(value, ["type", "attrs", "content", "marks", "text"], {
    path,
    otherwise: "invalid-node",
  });
  if (type === "text") {
    return readText(rest, path, found);
  }
  if (!hasKey(NODES, type)) {
    throw new ChapterError(typeof type === "string" ? "unknown-node" : "invalid-node", path);
  }
  const rule = NODES[type];
  if ("text" in rest || ("marks" in rest && type !== "hard_break" && !isEmptyArray(rest.marks))) {
    throw new ChapterError("invalid-node", path);
  }
  const attrs = readAttrs(rest.attrs, rule, path);
  if (type === "footnote_block") {
    addFootnote(attrs?.id as string, path, found);
  }
  // 편집기는 선택 영역의 줄바꿈에도 마크를 붙인다. 뜻이 없으므로 모양만 보고 뺀다.
  readMarks(rest.marks, path);
  const content = readArray(rest.content, path).flatMap(
    (child, index) => readNode(child, [...path, index], found) ?? [],
  );
  if (!rule.content(content.map((child) => child.type))) {
    throw new ChapterError("invalid-content", path);
  }
  return record<ChapterNode>({ type, attrs, content: filled(content) });
}

function readText(
  { text, marks, ...rest }: Fields,
  path: readonly number[],
  found: Found,
): Text | undefined {
  if (typeof text !== "string" || "attrs" in rest || "content" in rest) {
    throw new ChapterError("invalid-node", path);
  }
  const written = readString(text, path);
  const read = readMarks(marks, path);
  if (written === "") {
    return;
  }
  found.characters += Array.from(written).length;
  for (const mark of read) {
    if (mark.type === "footnote") {
      found.references.push({ id: mark.attrs.id, path });
    }
  }
  return record<Text>({ type: "text", marks: filled(read), text: written });
}

function readMarks(value: unknown, path: readonly number[]): Mark[] {
  const marks = readArray(value, path).map((mark) => readMark(mark, path));
  const types = new Set(marks.map(({ type }) => type));
  if (
    types.size < marks.length ||
    CONFLICTS.some(([one, other]) => types.has(one) && types.has(other))
  ) {
    throw new ChapterError("conflicting-marks", path);
  }
  return marks;
}

function readMark(value: unknown, path: readonly number[]): Mark {
  const { type, attrs } = readFields(value, ["type", "attrs"], { path, otherwise: "invalid-node" });
  if (!hasKey(MARKS, type)) {
    throw new ChapterError(typeof type === "string" ? "unknown-mark" : "invalid-node", path);
  }
  const mark = record<Mark>({ type, attrs: readAttrs(attrs, { attrs: MARKS[type] }, path) });
  if (mark.type === "link" && !LINK.test(mark.attrs.href.toLowerCase())) {
    throw new ChapterError("forbidden-link", path);
  }
  return mark;
}

/** `optional` 말고는 모두 있어야 한다. 기본값을 채우지 않는다. ProseMirror 는 언제나 모두 적는다. */
function readAttrs(
  value: unknown,
  { attrs: required = {}, optional = {} }: Pick<NodeRule, "attrs" | "optional">,
  path: readonly number[],
): Fields | undefined {
  const rules = { ...required, ...optional };
  const names = Object.keys(rules);
  const given = readFields(value === undefined ? {} : value, names, {
    path,
    otherwise: "invalid-attribute",
  });
  const attrs = record({});
  for (const name of names) {
    const attr = given[name];
    if (Object.hasOwn(optional, name) && (attr === undefined || attr === null)) {
      continue;
    }
    const read = typeof attr === "string" ? readString(attr, path) : attr;
    if (!rules[name]?.(read)) {
      throw new ChapterError("invalid-attribute", path);
    }
    attrs[name] = read;
  }
  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

function addFootnote(id: string, path: readonly number[], { footnotes }: Found): void {
  if (footnotes.has(id)) {
    throw new ChapterError("duplicate-footnote", path);
  }
  footnotes.add(id);
}

/** 객체가 직접 가진 키만 옮긴다. 물려받은 값을 문서의 것으로 읽지 않는다. */
function readFields(
  value: unknown,
  known: readonly string[],
  { path, otherwise }: { path: readonly number[]; otherwise: "invalid-node" | "invalid-attribute" },
): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ChapterError(otherwise, path);
  }
  const fields = record({});
  for (const [key, field] of Object.entries(value)) {
    if (known.includes(key)) {
      fields[key] = field;
    } else if (!PROTOTYPE_KEYS.has(key)) {
      throw new ChapterError("unknown-attribute", path);
    }
  }
  return fields;
}

function readArray(value: unknown, path: readonly number[]): readonly unknown[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new ChapterError("invalid-node", path);
  }
  return value;
}

/** 짝 없는 서로게이트는 글자가 깨진 것이라 거절하고, EPUB 에 적을 수 없는 제어 문자는 보이지 않으니 뺀다. */
function readString(value: string, path: readonly number[]): string {
  if (LONE_SURROGATE.test(value)) {
    throw new ChapterError("lone-surrogate", path);
  }
  return value.replace(NOT_XML, "");
}

const isEmptyArray = (value: unknown) => Array.isArray(value) && value.length === 0;

/** 빈 배열은 적지 않는다. ProseMirror 와 같다. */
const filled = <T>(items: readonly T[]) => (items.length > 0 ? items : undefined);

/** `Object.prototype` 을 물려받지 않는 객체. 값이 없는 키는 뺀다. */
function record<T extends object = Fields>(fields: Fields): T {
  const result = Object.create(null);
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}
