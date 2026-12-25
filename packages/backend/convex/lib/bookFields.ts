/**
 * 프로젝트와 챕터에 적는 글자의 상한(docs/REQUIREMENTS.md §7.2). 문서가 가장 커도 프로젝트 200개와 챕터 8 192개의 목록이
 * 한 트랜잭션의 읽기 한도(16 MiB)에 든다. 늘리려면 그 셈을 다시 한다(docs/ARCHITECTURE.md §5.1).
 */

import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel.js";

type Book = Pick<Doc<"projects">, "title" | "language" | "metadata">;
type BookFields = Required<Omit<Book, "metadata"> & Book["metadata"]>;

/** 주제와 기여자가 저마다 가질 수 있는 수. */
const MAX_ITEMS = 40;

/** 메타데이터에 필드를 더하고 여기서 빠뜨리면 타입 검사가 막는다. */
const checks: { [Field in keyof BookFields]: (value: BookFields[Field]) => void } = {
  title: (title) => checkLength("title", title, 500),
  language: (language) => checkLength("language", language, 35),
  author: (author) => checkLength("author", author, 500),
  publisher: (publisher) => checkLength("publisher", publisher, 500),
  isbn: (isbn) => checkLength("isbn", isbn, 50),
  description: (description) => checkLength("description", description, 5000),
  subjects: (subjects) => {
    checkCount("subjects", subjects);
    for (const subject of subjects) {
      checkLength("subjects", subject, 100);
    }
  },
  contributors: (contributors) => {
    checkCount("contributors", contributors);
    for (const { name, role } of contributors) {
      checkLength("contributors.name", name, 120);
      checkLength("contributors.role", role, 50);
    }
  },
};

/** 넘긴 필드가 하나라도 상한을 넘으면 예외를 던진다. */
export function checkBook({ metadata, ...fields }: Partial<Book>): void {
  const given = { ...fields, ...metadata };
  for (const field of Object.keys(checks) as (keyof BookFields)[]) {
    checkField(given, field);
  }
}

function checkField<Field extends keyof BookFields>(
  given: Partial<BookFields>,
  field: Field,
): void {
  const value: BookFields[Field] | undefined = given[field];
  if (value !== undefined) {
    checks[field](value);
  }
}

export function checkChapterTitle(title: string): void {
  checkLength("title", title, 300);
}

// 오류에는 적힌 글을 담지 않는다. 책 제목이 로그에 남는다.

function checkLength(field: string, text: string, max: number): void {
  if (Array.from(text).length > max) {
    throw new ConvexError({ code: "field-too-long", field, max });
  }
}

function checkCount(field: string, items: readonly unknown[]): void {
  if (items.length > MAX_ITEMS) {
    throw new ConvexError({ code: "too-many-items", field, max: MAX_ITEMS });
  }
}
