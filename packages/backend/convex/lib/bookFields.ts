import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel.js";

type Book = Pick<Doc<"projects">, "title" | "language" | "metadata">;

/**
 * 프로젝트와 챕터에 적는 글자의 상한(docs/REQUIREMENTS.md §7.2). 문서가 가장 커도 프로젝트 200개와 챕터 8 192개의 목록이
 * 한 트랜잭션의 읽기 한도(16 MiB)에 든다. 늘리려면 그 셈을 다시 한다(docs/ARCHITECTURE.md §5.1).
 */
const MAX_CHARACTERS = {
  title: 500,
  language: 35,
  author: 500,
  publisher: 500,
  isbn: 50,
  description: 5000,
  subjects: 100,
  "contributors.name": 100,
  "contributors.role": 50,
} as const;

const MAX_CHAPTER_TITLE_CHARACTERS = 300;

/** 주제와 기여자가 저마다 가질 수 있는 수. */
const MAX_ITEMS = 50;

/** 넘긴 필드가 하나라도 상한을 넘으면 예외를 던진다. */
export function checkBook({ title, language, metadata }: Partial<Book>): void {
  const { author, publisher, isbn, description, subjects = [], contributors = [] } = metadata ?? {};
  for (const [field, items] of Object.entries({ subjects, contributors })) {
    if (items.length > MAX_ITEMS) {
      throw new ConvexError({ code: "too-many-items", field, max: MAX_ITEMS });
    }
  }
  const texts: Record<keyof typeof MAX_CHARACTERS, readonly (string | undefined)[]> = {
    title: [title],
    language: [language],
    author: [author],
    publisher: [publisher],
    isbn: [isbn],
    description: [description],
    subjects,
    "contributors.name": contributors.map(({ name }) => name),
    "contributors.role": contributors.map(({ role }) => role),
  };
  for (const [field, max] of Object.entries(MAX_CHARACTERS)) {
    for (const text of texts[field as keyof typeof MAX_CHARACTERS]) {
      checkLength(field, text, max);
    }
  }
}

export function checkChapterTitle(title: string): void {
  checkLength("title", title, MAX_CHAPTER_TITLE_CHARACTERS);
}

/** 오류에 적힌 글을 담지 않는다. 책 제목이 로그에 남는다. */
function checkLength(field: string, text: string | undefined, max: number): void {
  if (Array.from(text ?? "").length > max) {
    throw new ConvexError({ code: "field-too-long", field, max });
  }
}
