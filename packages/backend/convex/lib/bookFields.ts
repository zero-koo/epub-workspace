/**
 * 프로젝트와 챕터와 상용구에 적는 글자의 상한(docs/REQUIREMENTS.md §7.2). 문서가 가장 커도 프로젝트 200개와 챕터 8 192개의 목록이
 * 한 트랜잭션의 읽기 한도(16 MiB)에 든다. 늘리려면 그 셈을 다시 한다(docs/ARCHITECTURE.md §5.1).
 */

import { isBookStyle } from "@epub/epub/book-style";
import { ConvexError, compareValues } from "convex/values";
import type { Doc } from "../_generated/dataModel.js";

type Book = Pick<Doc<"projects">, "title" | "language" | "metadata">;
type BookFields = Required<Omit<Book, "metadata"> & Book["metadata"]>;

/** 주제와 기여자가 저마다 가질 수 있는 수. */
const MAX_ITEMS = 40;

/** `check` 는 상한을 넘으면 예외를 던지고, `fit` 은 상한에 맞게 줄인다. */
interface Rule<Value> {
  check: (value: Value) => void;
  fit: (value: Value) => Value;
}

// 오류에는 적힌 글을 담지 않는다. 책 제목이 로그에 남는다.

const text = (field: string, max: number): Rule<string> => ({
  check: (value) => {
    if (Array.from(value).length > max) {
      throw new ConvexError({ code: "field-too-long", field, max });
    }
  },
  fit: (value) => Array.from(value).slice(0, max).join(""),
});

const list = <Item>(field: string, item: Rule<Item>): Rule<Item[]> => ({
  check: (items) => {
    if (items.length > MAX_ITEMS) {
      throw new ConvexError({ code: "too-many-items", field, max: MAX_ITEMS });
    }
    items.forEach(item.check);
  },
  fit: (items) => items.slice(0, MAX_ITEMS).map(item.fit),
});

const languageTag = text("language", 35);
const contributorName = text("contributors.name", 120);
const contributorRole = text("contributors.role", 50);
const chapterTitle = text("title", 300);
const clipName = text("clip.name", 50);

/** 메타데이터에 필드를 더하고 여기서 빠뜨리면 타입 검사가 막는다. */
const rules: { [Field in keyof BookFields]: Rule<BookFields[Field]> } = {
  title: text("title", 500),
  language: {
    check: languageTag.check,
    // 중간에서 자르면 태그가 아니게 된다. `ko-…` 는 `ko` 로 줄인다.
    fit: (tag) =>
      languageTag.fit(tag) === tag ? tag : languageTag.fit(tag.split("-", 1).join("")),
  },
  author: text("author", 500),
  publisher: text("publisher", 500),
  isbn: text("isbn", 50),
  description: text("description", 5000),
  subjects: list("subjects", text("subjects", 100)),
  contributors: list("contributors", {
    check: ({ name, role }) => {
      contributorName.check(name);
      contributorRole.check(role);
    },
    fit: ({ name, role }) => ({ name: contributorName.fit(name), role: contributorRole.fit(role) }),
  }),
};
const fields = Object.keys(rules) as (keyof BookFields)[];

/** 넘긴 필드가 하나라도 상한을 넘으면 예외를 던진다. 작가가 적은 값에 쓴다. */
export function checkBook({ metadata, ...given }: Partial<Book>): void {
  for (const field of fields) {
    checkField({ ...given, ...metadata }, field);
  }
}

function checkField<Field extends keyof BookFields>(
  given: Partial<BookFields>,
  field: Field,
): void {
  const value: BookFields[Field] | undefined = given[field];
  if (value !== undefined) {
    rules[field].check(value);
  }
}

/** 상한을 넘는 필드를 줄이고 줄인 필드의 이름을 준다. 가져온 책에 쓴다. 원본 EPUB 이 남아 있어 잃는 것이 없다. */
export function fitBook({ metadata, ...rest }: Book): {
  book: Book;
  shortened: (keyof BookFields)[];
} {
  const given: Partial<BookFields> = { ...rest, ...metadata };
  const fitted = Object.fromEntries(fields.flatMap((field) => fitField(given, field)));
  const { title, language, ...fittedMetadata } = fitted as Book["metadata"] & typeof rest;
  return {
    book: { title, language, metadata: fittedMetadata },
    shortened: fields.filter((field) => compareValues(given[field], fitted[field]) !== 0),
  };
}

function fitField<Field extends keyof BookFields>(
  given: Partial<BookFields>,
  field: Field,
): [Field, BookFields[Field]][] {
  const value: BookFields[Field] | undefined = given[field];
  return value === undefined ? [] : [[field, rules[field].fit(value)]];
}

/** 화면은 범위 안의 값만 보낸다. */
export function checkStyle(style: Doc<"projects">["style"]): void {
  if (style !== undefined && !isBookStyle(style)) {
    throw new ConvexError({ code: "invalid-arguments" });
  }
}

export const checkChapterTitle = (title: string): void => chapterTitle.check(title);
export const checkClipName = (name: string): void => clipName.check(name);
export const fitChapterTitle = (title: string): string => chapterTitle.fit(title);
