import { UPLOAD_RULES } from "@epub/backend/convex/assets.js";
import { checkBook } from "@epub/backend/convex/lib/bookFields.js";
import { describe, expect, it } from "vitest";
import {
  addContributor,
  addSubject,
  type BookDraft,
  type BookFields,
  draftOf,
  errorsOf,
  fieldsOf,
  isEdited,
  LIMITS,
  type LimitedField,
  MAX_ITEMS,
  parseLanguageTag,
  startForm,
  WRITTEN,
} from "./bookForm.js";
import { COVER_TYPES, MAX_COVER_BYTES, refusalOf } from "./coverUpload.js";

/** 내보내기의 규칙. 편집기의 의존성이 아니라 타입 검사가 닿지 않는 길로 부른다. */
const EXPORTER = new URL("../../../../../packages/epub/src/epub-build/language.ts", import.meta.url)
  .pathname;
const { languageTag } = (await import(EXPORTER)) as { languageTag: (language: string) => string };

const BARE: BookFields = {
  title: "봄밤",
  language: "ko",
  metadata: { subjects: [], contributors: [] },
};
const FULL: BookFields = {
  title: "봄밤",
  language: "en-US",
  metadata: {
    author: "한지우",
    publisher: "푸른문",
    isbn: "9791100000000",
    description: "첫 줄\n둘째 줄",
    subjects: ["판타지", "성장"],
    contributors: [
      { name: "김옮김", role: "trl" },
      { name: "이감수", role: "감수" },
    ],
  },
};

const edited = (change: Partial<BookDraft>): BookDraft => ({ ...draftOf(BARE), ...change });

describe("칸과 저장할 값", () => {
  it("책을 칸에 옮겼다가 그대로 저장하면 같다", () => {
    expect(fieldsOf(draftOf(FULL))).toEqual(FULL);
    expect(fieldsOf(draftOf(BARE))).toEqual(BARE);
  });

  it("비운 칸은 필드를 남기지 않고, 앞뒤 공백은 뺀다", () => {
    const emptied = { author: "", publisher: " ", isbn: "", description: "\n" };
    expect(fieldsOf({ ...draftOf(FULL), ...emptied, title: " 봄밤 " }).metadata).toEqual({
      subjects: FULL.metadata.subjects,
      contributors: FULL.metadata.contributors,
    });
  });

  it("더하지 않고 적어만 둔 주제와 기여자도 저장한다", () => {
    const draft = edited({
      newSubject: "로맨스",
      newContributor: { name: "박그림", roleChoice: "ill", writtenRole: "" },
    });
    expect(fieldsOf(draft).metadata).toEqual({
      subjects: ["로맨스"],
      contributors: [{ name: "박그림", role: "ill" }],
    });
  });

  it("가져온 글의 앞뒤 공백은 고친 것으로 세지 않는다", () => {
    const form = startForm({ ...BARE, title: " 봄밤 " });
    expect(isEdited(form)).toBe(false);
    expect(isEdited({ ...form, draft: { ...form.draft, author: "한" } })).toBe(true);
  });

  it("같은 주제는 한 번만 넣고, 역할은 직접 쓸 수 있다", () => {
    const once = addSubject(edited({ newSubject: "판타지" }));
    expect(addSubject({ ...once, newSubject: " 판타지 " })).toEqual(once);
    const written = addContributor(
      edited({ newContributor: { name: "이감수", roleChoice: WRITTEN, writtenRole: "감수" } }),
    );
    expect(fieldsOf(written).metadata.contributors).toEqual([{ name: "이감수", role: "감수" }]);
  });
});

/** 칸 하나를 채운 책. */
const FILLED: Record<LimitedField, (text: string) => BookDraft> = {
  title: (title) => edited({ title }),
  author: (author) => edited({ author }),
  description: (description) => edited({ description }),
  publisher: (publisher) => edited({ publisher }),
  isbn: (isbn) => edited({ isbn }),
  language: (writtenLanguage) => edited({ languageChoice: WRITTEN, writtenLanguage }),
  subjects: (newSubject) => edited({ newSubject }),
  "contributors.name": (name) =>
    edited({ newContributor: { name, roleChoice: "trl", writtenRole: "" } }),
  "contributors.role": (writtenRole) =>
    edited({ newContributor: { name: "이감수", roleChoice: WRITTEN, writtenRole } }),
};
const EMOJI = "😀";
/** 길이가 `length` 인 언어 태그. */
const longTag = (length: number) => `en-x-${"a1234567-".repeat(5)}`.slice(0, length);

describe("상한", () => {
  it.each(Object.keys(LIMITS) as LimitedField[])(
    "%s 는 상한까지 되고 하나 넘으면 서버와 같이 거절한다",
    (field) => {
      const text = (length: number) =>
        field === "language" ? longTag(length) : EMOJI.repeat(length);
      const atLimit = FILLED[field](text(LIMITS[field]));
      expect(errorsOf(atLimit)).toEqual({});
      expect(() => checkBook(fieldsOf(atLimit))).not.toThrow();

      const over = FILLED[field](text(LIMITS[field] + 1));
      expect(Object.keys(errorsOf(over))).toEqual([field]);
      expect(errorsOf(over)[field]).toMatch(/너무 깁니다\.$/u);
      expect(() => checkBook(fieldsOf(over))).toThrow("field-too-long");
    },
  );

  it("주제는 서버가 받는 수까지만 더할 수 있다", () => {
    const subjects = Array.from({ length: MAX_ITEMS }, (_, index) => `주제 ${index}`);
    const book = (items: string[]) => ({
      ...BARE,
      metadata: { ...BARE.metadata, subjects: items },
    });
    expect(() => checkBook(book(subjects))).not.toThrow();
    expect(() => checkBook(book([...subjects, "하나 더"]))).toThrow("too-many-items");
  });

  it("제목은 비울 수 없고, 직접 쓰는 역할과 이름은 함께 있어야 한다", () => {
    expect(errorsOf(edited({ title: " " })).title).toBe("제목을 적어 주세요.");
    const nameless = { name: "", roleChoice: WRITTEN, writtenRole: "감수" } as const;
    expect(errorsOf(edited({ newContributor: nameless }))).toEqual({
      "contributors.name": "이름을 적어 주세요.",
    });
    const roleless = { name: "이감수", roleChoice: WRITTEN, writtenRole: "" } as const;
    expect(errorsOf(edited({ newContributor: roleless }))).toEqual({
      "contributors.role": "역할을 적어 주세요.",
    });
  });
});

describe("언어 태그", () => {
  it.each(["ko", "en-US", "zh-Hant"])("%s 는 된다", (tag) => {
    expect(errorsOf(FILLED.language(tag))).toEqual({});
    expect(fieldsOf(FILLED.language(tag)).language).toBe(tag);
  });

  it.each(["korean!", "Korean", "한국어", ""])("「%s」 는 거절한다", (tag) => {
    expect(errorsOf(FILLED.language(tag)).language).toBe("언어 태그가 아닙니다. 예: ko, en-US");
  });

  it.each([
    ...["ko", "ko_KR", " en-US ", "zh-Hant", "zh-cmn-Hans-CN", "es-419", "de-1996", "sl-rozaj"],
    ...["en-u-ca-gregory", "en-x-a", "x-klingon", "korean!", "Korean", "a", "ko-", "-ko", "", "한"],
  ])("내보내기와 같은 답을 준다: 「%s」", (text) => {
    const exported = () => {
      try {
        return languageTag(text);
      } catch {
        return null;
      }
    };
    expect(parseLanguageTag(text)).toBe(exported());
  });
});

describe("표지로 올릴 파일", () => {
  it("서버와 같은 형식과 크기를 받는다", () => {
    expect(COVER_TYPES).toEqual(UPLOAD_RULES.cover.contentTypes);
    expect(MAX_COVER_BYTES).toBe(UPLOAD_RULES.cover.maxBytes);
  });

  it.each([
    ["image/webp", 10_000_000, null],
    ["image/png", 10_000_001, "file-too-large"],
    ["image/png", 0, "file-empty"],
    ["image/gif", 10, "file-type-not-allowed"],
    ["", 10, "file-type-not-allowed"],
  ])("%s 의 %i 바이트", (type, size, code) => {
    expect(refusalOf({ type, size })).toBe(code);
  });
});
