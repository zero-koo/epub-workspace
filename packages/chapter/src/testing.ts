/** 다른 패키지의 테스트도 쓰는 생성기. 제품 코드에서 부르지 않는다. */

import {
  type Arbitrary,
  array,
  constant,
  constantFrom,
  integer,
  oneof,
  option,
  record,
  shuffledSubarray,
  string,
  stringMatching,
  subarray,
  tuple,
  uniqueArray,
  webUrl,
} from "fast-check";
import type {
  Align,
  Block,
  Blocks,
  ChapterDoc,
  FootnoteBlock,
  Inline,
  ListItem,
  Mark,
  Paragraph,
} from "./document.js";

/** 문서 안에서 목록과 인용이 겹치는 정도. 상한 32 는 `validateShape` 의 테스트가 본다. */
const NESTING = 2;

const ASSET_ID = /^[a-z0-9]{8}$/u;
const FOOTNOTE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,7}$/u;
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** 마크업으로 읽히기 쉬운 글자, 한글의 두 정규형, 서로게이트 쌍, 뜻 있는 공백. */
const text = oneof(
  constantFrom(
    "가나다",
    "漢字",
    "\u1112\u1161\u11ab",
    "𠮷",
    "👩‍💻",
    " ",
    "  ",
    "\u00a0",
    "\t",
    "\n",
    "\r",
    "<b>",
    "&amp;",
    "]]>",
    "<!--",
    "\"'",
  ),
  string({ unit: "binary", minLength: 1, maxLength: 8 })
    .map((value) => value.replace(NOT_XML, ""))
    .filter((value) => value !== ""),
);

const href = oneof(
  webUrl({ withQueryParameters: true, withFragments: true }),
  constantFrom("mailto:author@example.com", "HTTPS://example.com/a?b=1&c=2"),
);

const footnoteId = stringMatching(FOOTNOTE_ID);

const listOf = <T>(item: Arbitrary<T>): Arbitrary<[T, ...T[]]> =>
  tuple(item, array(item, { maxLength: 2 })).map(([first, rest]) => [first, ...rest]);

const marksWith = (ids: readonly string[]): Arbitrary<Mark[]> =>
  tuple(
    subarray<Mark>([
      { type: "bold" },
      { type: "italic" },
      { type: "underline" },
      { type: "strikethrough" },
    ]),
    option(constantFrom<Mark>({ type: "superscript" }, { type: "subscript" })),
    option(text.map((reading): Mark => ({ type: "ruby", attrs: { reading } }))),
    option(
      oneof(
        href.map((value): Mark => ({ type: "link", attrs: { href: value } })),
        ...(ids.length > 0
          ? [constantFrom(...ids).map((id): Mark => ({ type: "footnote", attrs: { id } }))]
          : []),
      ),
    ),
  )
    .map(([plain, script, ruby, anchor]) =>
      [...plain, anchor?.type === "footnote" ? null : script, ruby, anchor].filter(
        (mark) => mark !== null,
      ),
    )
    .chain((marks) => shuffledSubarray(marks, { minLength: marks.length }));

const aligned = option(
  constantFrom<Align>("left", "center", "right", "justify").map((align) => ({ align })),
  { nil: {}, freq: 1 },
);

function blocksWith(ids: readonly string[]): Arbitrary<Blocks> {
  const marks = marksWith(ids);
  const inlines: Arbitrary<Inline[]> = array(
    oneof(
      {
        weight: 4,
        arbitrary: tuple(marks, array(text, { minLength: 1, maxLength: 2 })).map(
          ([shared, parts]) =>
            parts.map((part): Inline => ({ type: "text", marks: shared, text: part })),
        ),
      },
      { weight: 1, arbitrary: constant<Inline[]>([{ type: "hard_break" }]) },
    ),
    { maxLength: 5 },
  ).map((groups) => groups.flat());
  const paragraph: Arbitrary<Paragraph> = tuple(aligned, inlines).map(([attrs, content]) => ({
    type: "paragraph",
    ...("align" in attrs && { attrs }),
    content,
  }));
  const leaf: Arbitrary<Block> = oneof(
    { weight: 3, arbitrary: paragraph },
    {
      weight: 1,
      arbitrary: record({
        type: constant("heading"),
        attrs: tuple(constantFrom(1, 2, 3), aligned).map(([level, align]) => ({
          level,
          ...align,
        })),
        content: inlines,
      }),
    },
    { weight: 1, arbitrary: constant({ type: "horizontal_rule" }) },
    {
      weight: 1,
      arbitrary: record({
        type: constant("image"),
        attrs: record({
          src: stringMatching(ASSET_ID),
          alt: oneof(constant(""), text),
        }),
        content: inlines,
      }),
    },
  );
  const nested = (block: Arbitrary<Block>): Arbitrary<Block> => {
    const items = listOf<ListItem>(
      record({
        type: constant("list_item"),
        content: tuple(paragraph, array(block, { maxLength: 2 })).map(
          ([first, rest]): [Paragraph, ...Block[]] => [first, ...rest],
        ),
      }),
    );
    return oneof(
      { weight: 3, arbitrary: leaf },
      {
        weight: 1,
        arbitrary: record({ type: constant("blockquote"), content: listOf(block) }),
      },
      { weight: 1, arbitrary: record({ type: constant("bullet_list"), content: items }) },
      {
        weight: 1,
        arbitrary: record({
          type: constant("ordered_list"),
          attrs: record({ start: integer({ min: -3, max: 2026 }) }),
          content: items,
        }),
      },
    );
  };
  return listOf(Array.from({ length: NESTING }).reduce<Arbitrary<Block>>(nested, leaf));
}

/**
 * `validateShape` 를 통과하는 문서. 정규형은 아니다. 마크의 순서가 섞이고, 나뉜 텍스트와 빈 배열이 있다.
 *
 * 글자에는 `\r` 과 정규화하지 않은 한글이 들어 있다.
 */
export const chapterDocs = (): Arbitrary<ChapterDoc> =>
  uniqueArray(footnoteId, { maxLength: 3 })
    .chain((ids) => {
      const blocks = blocksWith(ids);
      const footnotes = ids.map(
        (id): Arbitrary<FootnoteBlock> =>
          blocks.map((content) => ({ type: "footnote_block", attrs: { id }, content })),
      );
      return tuple(blocks, tuple(...footnotes));
    })
    .map(([blocks, footnotes]) => ({ type: "doc", content: [...blocks, ...footnotes] }));
