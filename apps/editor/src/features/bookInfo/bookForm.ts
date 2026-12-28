/** 책 정보 칸의 규칙. 서버의 `convex/lib/bookFields.ts` 와 같은 상한을 보고, 화면은 이것만 부른다. */

import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import { countCharacters } from "../../lib/format.js";
import { codeMessage } from "../../lib/messages.js";

/** `projects.save` 에 보내는 것. 표지는 따로 바로 저장한다. */
export type BookFields = Pick<Doc<"projects">, "title" | "language" | "metadata">;

export const LISTED_LANGUAGES = ["ko", "en", "ja", "zh-Hans", "zh-Hant"] as const;
/** 고르는 칸의 「직접 입력」. */
export const WRITTEN = "written";
export type LanguageChoice = (typeof LISTED_LANGUAGES)[number] | typeof WRITTEN;

/** MARC 의 역할 코드. 전자책에는 이 코드를 적는 것이 표준이다. */
export const LISTED_ROLES = { trl: "옮긴이", ill: "그린이", edt: "엮은이" } as const;
export type RoleChoice = keyof typeof LISTED_ROLES | typeof WRITTEN;
/** 고르는 칸에는 없지만 가져온 책에 있다. 둘째 저자부터 이 역할의 기여자가 된다. */
const ROLE_NAMES: ReadonlyMap<string, string> = new Map([
  ...Object.entries(LISTED_ROLES),
  ["aut", "지은이"],
]);

export const roleName = (role: string): string => ROLE_NAMES.get(role) ?? role;

export const MAX_ITEMS = 40;
/** docs/REQUIREMENTS.md §7.2. 코드 포인트로 센다. */
export const LIMITS = {
  title: 500,
  author: 500,
  language: 35,
  description: 5000,
  publisher: 500,
  isbn: 50,
  subjects: 100,
  "contributors.name": 120,
  "contributors.role": 50,
} as const;
export type LimitedField = keyof typeof LIMITS;

interface Subject {
  id: string;
  value: string;
}
interface Contributor {
  id: string;
  name: string;
  role: string;
}

/** 칸에 적힌 그대로. 더하지 않고 적어만 둔 주제와 기여자도 저장할 때 들어간다. */
export interface BookDraft {
  title: string;
  author: string;
  languageChoice: LanguageChoice;
  writtenLanguage: string;
  description: string;
  publisher: string;
  isbn: string;
  subjects: readonly Subject[];
  newSubject: string;
  contributors: readonly Contributor[];
  newContributor: NewContributor;
}

export interface NewContributor {
  name: string;
  roleChoice: RoleChoice;
  writtenRole: string;
}

const NO_CONTRIBUTOR: NewContributor = { name: "", roleChoice: "trl", writtenRole: "" };

export function draftOf({ title, language, metadata }: BookFields): BookDraft {
  const listed = LISTED_LANGUAGES.find((tag) => tag === language);
  return {
    title,
    author: metadata.author ?? "",
    languageChoice: listed ?? WRITTEN,
    writtenLanguage: listed === undefined ? language : "",
    description: metadata.description ?? "",
    publisher: metadata.publisher ?? "",
    isbn: metadata.isbn ?? "",
    subjects: metadata.subjects.map((value) => ({ id: crypto.randomUUID(), value })),
    newSubject: "",
    contributors: metadata.contributors.map((one) => ({ id: crypto.randomUUID(), ...one })),
    newContributor: NO_CONTRIBUTOR,
  };
}

/** 저장할 값. 비운 칸은 없는 필드가 된다. */
export function fieldsOf(draft: BookDraft): BookFields {
  const { subjects, contributors } = addContributor(addSubject(draft));
  const written = draft.writtenLanguage.trim();
  return {
    title: draft.title.trim(),
    language:
      draft.languageChoice === WRITTEN
        ? (parseLanguageTag(written) ?? written)
        : draft.languageChoice,
    metadata: {
      ...present("author", draft.author),
      ...present("publisher", draft.publisher),
      ...present("isbn", draft.isbn),
      ...present("description", draft.description),
      subjects: subjects.map(({ value }) => value),
      contributors: contributors.map(({ name, role }) => ({ name, role })),
    },
  };
}

function present<Field extends string>(field: Field, text: string): Partial<Record<Field, string>> {
  const value = text.trim();
  return value === "" ? {} : ({ [field]: value } as Record<Field, string>);
}

/** 적힌 값이 같은지. 서버가 준 객체는 필드의 순서가 다를 수 있다. */
export function isSameBook(one: BookFields, other: BookFields): boolean {
  return serialize(one) === serialize(other);
}

const serialize = ({ title, language, metadata }: BookFields): string =>
  JSON.stringify([
    title,
    language,
    metadata.author,
    metadata.publisher,
    metadata.isbn,
    metadata.description,
    metadata.subjects,
    metadata.contributors.map(({ name, role }) => [name, role]),
  ]);

/** 적어 둔 주제를 목록에 더한다. 비었으면 그대로고, 이미 있으면 칸만 비운다. */
export function addSubject(draft: BookDraft): BookDraft {
  const value = draft.newSubject.trim();
  if (value === "") {
    return draft;
  }
  const isKnown = draft.subjects.some((subject) => subject.value === value);
  return {
    ...draft,
    subjects: isKnown ? draft.subjects : [...draft.subjects, { id: crypto.randomUUID(), value }],
    newSubject: "",
  };
}

export function addContributor(draft: BookDraft): BookDraft {
  const { name, roleChoice, writtenRole } = draft.newContributor;
  const trimmed = name.trim();
  if (trimmed === "") {
    return draft;
  }
  const role = roleChoice === WRITTEN ? writtenRole.trim() : roleChoice;
  return {
    ...draft,
    contributors: [...draft.contributors, { id: crypto.randomUUID(), name: trimmed, role }],
    newContributor: NO_CONTRIBUTOR,
  };
}

export type FieldErrors = Partial<Record<LimitedField, string>>;

/** 칸마다 틀린 이유. 더하는 칸은 적어 둔 글을 본다. */
export function errorsOf(draft: BookDraft): FieldErrors {
  const { newContributor } = draft;
  const isRoleWritten = newContributor.roleChoice === WRITTEN;
  const language = languageError(draft);
  const hasName = newContributor.name.trim() !== "";
  const hasRole = newContributor.writtenRole.trim() !== "";
  return {
    ...tooLong("title", draft.title),
    ...(draft.title.trim() === "" && { title: "제목을 적어 주세요." }),
    ...tooLong("author", draft.author),
    ...(language !== null && { language }),
    ...tooLong("description", draft.description),
    ...tooLong("publisher", draft.publisher),
    ...tooLong("isbn", draft.isbn),
    ...tooLong("subjects", draft.newSubject),
    ...tooLong("contributors.name", newContributor.name),
    ...(isRoleWritten && hasRole && !hasName && { "contributors.name": "이름을 적어 주세요." }),
    ...(isRoleWritten && hasName && !hasRole && { "contributors.role": "역할을 적어 주세요." }),
    ...(isRoleWritten && tooLong("contributors.role", newContributor.writtenRole)),
  };
}

function tooLong(field: LimitedField, text: string): FieldErrors {
  return countCharacters(text.trim()) > LIMITS[field]
    ? { [field]: codeMessage("field-too-long", { field }) }
    : {};
}

function languageError({ languageChoice, writtenLanguage }: BookDraft): string | null {
  if (languageChoice !== WRITTEN) {
    return null;
  }
  return parseLanguageTag(writtenLanguage) === null
    ? "언어 태그가 아닙니다. 예: ko, en-US"
    : (tooLong("language", writtenLanguage).language ?? null);
}

/** 내보내기가 받는 태그. `packages/epub/src/epub-build/language.ts` 와 같고 테스트가 견준다. */
const LANGUAGE_TAG = new RegExp(
  [
    "^(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}",
    "(?:-[a-z]{4})?",
    "(?:-(?:[a-z]{2}|[0-9]{3}))?",
    "(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*",
    "(?:-[a-wyz0-9](?:-[a-z0-9]{2,8})+)*",
    "(?:-x(?:-[a-z0-9]{1,8})+)?",
    "|x(?:-[a-z0-9]{1,8})+)$",
  ].join(""),
  "iu",
);

/** 언어 태그가 아니면 `null` 이다. 흔한 표기인 `ko_KR` 은 `ko-KR` 로 고친다. */
export function parseLanguageTag(text: string): string | null {
  const tag = text.trim().replaceAll("_", "-");
  return LANGUAGE_TAG.test(tag) ? tag : null;
}

/** 고치는 중인 책. */
export interface BookForm {
  /** 고치기 시작할 때 서버에 있던 값. */
  base: BookFields;
  draft: BookDraft;
  /** 틀린 이유를 보일 칸. */
  checked: ReadonlySet<LimitedField>;
}

export const startForm = (base: BookFields): BookForm => ({
  base,
  draft: draftOf(base),
  checked: new Set(),
});

/** 저장하지 않은 입력이 있다. 가져온 글의 앞뒤 공백처럼 저장할 때 다듬는 것은 세지 않는다. */
export const isEdited = ({ base, draft }: BookForm): boolean =>
  !isSameBook(fieldsOf(draft), fieldsOf(draftOf(base)));

export const ALL_FIELDS: ReadonlySet<LimitedField> = new Set(Object.keys(LIMITS) as LimitedField[]);
