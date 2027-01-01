/**
 * 서버의 코드를 화면의 말로 바꾸는 하나뿐인 표(docs/SCREENS.md §16).
 *
 * 코드의 타입은 백엔드가 준다. 표에서 코드 하나를 빠뜨리면 타입 검사가 실패한다.
 */

import type { Registration } from "@epub/backend/convex/assets.js";
import type { exportErrorValidator, JobError } from "@epub/backend/convex/jobs.js";
import type { ReportedError } from "@epub/backend/convex/lib/importErrors.js";
import type { PublicErrorCode } from "@epub/backend/convex/lib/publicErrors.js";
import type { ChapterErrorCode } from "@epub/chapter";
import { ConvexError, type Infer } from "convex/values";
import { PROJECT_LIMIT } from "./limits.js";
import { particleAfter } from "./particle.js";

type RegistrationError = Extract<Registration, { error: string }>["error"];
type ExportError = Infer<typeof exportErrorValidator>;
/** 가져오기와 내보내기가 함께 쓰는 이유. */
type SharedJobError = Exclude<JobError, ReportedError | ExportError>;

/** 바로 답이 오는 오류의 코드. 던지는 것과 파일마다 답으로 주는 것이 있다. */
export type ErrorCode = PublicErrorCode | RegistrationError;
export type ImportFailure = ReportedError | SharedJobError | "worker-failed";
export type ExportFailure = ExportError | SharedJobError;

/** 코드와 함께 오는 값. 책 정보의 칸 이름과 없어진 이미지다. */
interface ErrorDetails {
  field?: string;
  imageCount?: number;
}

type Message = string | ((details: ErrorDetails) => string);

export const UNKNOWN_ERROR = "문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요.";
const BROKEN_CHAPTER = "이 챕터를 저장하지 못했습니다. 쓴 글은 이 기기에 남아 있습니다.";
const CHAPTER_TOO_LONG =
  "챕터가 너무 깁니다. 25만 자까지 저장할 수 있습니다. 챕터를 나눠 주세요. 쓴 글은 이 기기에 남아 있습니다.";
const EMPTY_FILE = "빈 파일입니다.";
const BAD_IMAGE_SIZE =
  "이미지가 너무 크거나 크기를 알 수 없습니다. 5천만 화소보다 작게 줄여 주세요.";
const TOO_MANY_FILES = "한 번에 50개까지 올릴 수 있습니다.";
const QUOTA_EXCEEDED =
  "저장 공간 5 GB를 다 썼습니다. 쓰지 않는 책을 휴지통에서 영구 삭제하면 공간이 생깁니다.";

const MISSING_TITLE = "책 제목이 없습니다.";
const MISSING_LANGUAGE = "책의 언어가 없습니다.";
const NOTHING_TO_EXPORT = "책에 넣을 챕터가 없습니다. 초안을 포함하거나 초안 표시를 지워 주세요.";

const CHAPTER_ERRORS: Record<ChapterErrorCode, Message> = {
  "body-too-large": CHAPTER_TOO_LONG,
  "text-too-long": CHAPTER_TOO_LONG,
  "too-deep": "목록이나 인용이 너무 깊습니다. 안쪽을 밖으로 꺼내 주세요.",
  "forbidden-link": "쓸 수 없는 링크가 있습니다. 웹 주소와 메일 주소만 됩니다.",
  "newer-schema-version": "편집기가 새로워졌습니다. 새로고침해 주세요.",
  "invalid-json": BROKEN_CHAPTER,
  "invalid-node": BROKEN_CHAPTER,
  "unknown-node": BROKEN_CHAPTER,
  "unknown-mark": BROKEN_CHAPTER,
  "unknown-attribute": BROKEN_CHAPTER,
  "invalid-attribute": BROKEN_CHAPTER,
  "invalid-content": BROKEN_CHAPTER,
  "conflicting-marks": BROKEN_CHAPTER,
  "lone-surrogate": BROKEN_CHAPTER,
  "duplicate-footnote": BROKEN_CHAPTER,
  "footnote-not-found": BROKEN_CHAPTER,
  "invalid-schema-version": BROKEN_CHAPTER,
};

const ERRORS: Record<ErrorCode, Message> = {
  ...CHAPTER_ERRORS,
  unauthenticated: "로그인이 풀렸습니다. 쓰던 글은 이 기기에 남아 있습니다.",
  "not-found": "찾을 수 없습니다. 지웠거나 볼 수 없는 책입니다.",
  "project-limit-reached": `책은 ${PROJECT_LIMIT}권까지 둘 수 있습니다. 쓰지 않는 책을 휴지통으로 옮겨 주세요.`,
  "import-limit-reached":
    "한 번에 세 권까지 가져올 수 있습니다. 앞의 책이 끝난 뒤 다시 골라 주세요.",
  "file-quota-exceeded": QUOTA_EXCEEDED,
  "file-too-large": "파일이 너무 큽니다. 이미지와 표지는 10 MB, EPUB은 80 MB까지입니다.",
  "invalid-file-size": EMPTY_FILE,
  "file-empty": EMPTY_FILE,
  "file-not-reserved": "올린 시간이 지났습니다. 다시 올려 주세요.",
  "file-type-not-allowed":
    "쓸 수 없는 형식입니다. 이미지는 PNG, JPEG, WebP, GIF, SVG, 표지는 PNG, JPEG, WebP만 됩니다.",
  "file-type-mismatch": "파일 이름과 내용의 형식이 다릅니다. 다시 저장한 뒤 올려 주세요.",
  "image-too-many-pixels": BAD_IMAGE_SIZE,
  "image-size-unknown": BAD_IMAGE_SIZE,
  "svg-rejected": "안전하게 바꿀 수 없는 SVG입니다. PNG로 바꿔 올려 주세요.",
  "svg-sanitize-failed": "SVG를 처리하지 못했습니다. 다시 올려 주세요.",
  "svg-sanitizer-busy": "SVG 처리가 밀렸습니다.",
  "file-not-uploaded": "파일이 다 올라가지 않았습니다. 다시 시도해 주세요.",
  "too-many-files": TOO_MANY_FILES,
  "too-many-assets": TOO_MANY_FILES,
  "field-too-long": ({ field }) =>
    `${fieldName(field)}${particleAfter(fieldName(field), "이", "가")} 너무 깁니다.`,
  "too-many-items": ({ field }) =>
    `${fieldName(field)}${particleAfter(fieldName(field), "은", "는")} 40개까지 넣을 수 있습니다.`,
  "chapter-moved": "그사이 챕터의 순서가 바뀌었습니다. 순서를 보고 다시 시도해 주세요.",
  "toc-full":
    "목차에 더 담을 수 없습니다. 챕터와 부를 더해 8,192개까지입니다. 아무것도 바꾸지 않았습니다.",
  "memo-too-long": "메모는 500자까지 쓸 수 있습니다.",
  "invalid-cover": "표지로 쓸 수 없는 이미지입니다.",
  "too-many-images": "한 챕터에 이미지는 500장까지 넣을 수 있습니다.",
  "image-not-found": ({ imageCount }) =>
    imageCount === undefined
      ? "이미지가 지워져 저장할 수 없습니다."
      : `이미지 ${imageCount}장이 지워져 저장할 수 없습니다.`,
  "clip-limit-reached":
    "상용구는 100개까지 둘 수 있습니다. 쓰지 않는 상용구를 지운 뒤 다시 저장해 주세요.",
  "clip-too-long":
    "상용구 하나에 담기에는 글이 너무 깁니다. 한글로 6천 자쯤까지입니다. 나누어 저장해 주세요.",
  "clip-has-image": "상용구에는 이미지를 넣을 수 없습니다.",
  "missing-title": MISSING_TITLE,
  "missing-language": MISSING_LANGUAGE,
  "no-chapters": NOTHING_TO_EXPORT,
  "export-too-large": "책이 너무 커서 내보낼 수 없습니다. 챕터 제목과 책 정보를 줄여 주세요.",
  "export-limit-reached": () =>
    `오늘은 더 내보낼 수 없습니다. 하루 30번까지이고 ${resetTime()}에 다시 셉니다.`,
  "export-file-gone": "파일이 지워졌습니다. 다시 내보내 주세요.",
  // 화면의 잘못으로만 나오거나 화면이 쓰지 않는다.
  "invalid-arguments": UNKNOWN_ERROR,
  "invalid-request-key": UNKNOWN_ERROR,
  "file-repeated": UNKNOWN_ERROR,
  "not-a-font": UNKNOWN_ERROR,
};

const BOOK_TOO_LARGE = "책이 너무 큽니다. 80 MB, 풀었을 때 200 MB까지 가져올 수 있습니다.";
const BOOK_TOO_LONG = "본문이 너무 많아 가져올 수 없습니다. 책을 나눠 주세요.";
const NOT_EPUB = "EPUB 파일이 아니거나 파일이 깨졌습니다.";
const BROKEN_BOOK = "파일이 깨졌거나 표준에 맞지 않아 읽을 수 없습니다.";
const IMPORT_FAILED = "가져오지 못했습니다. 잠시 뒤에 다시 골라 주세요.";

const IMPORT_FAILURES: Record<ImportFailure, string> = {
  "drm-protected": "복사 방지(DRM)가 걸린 책이라 가져올 수 없습니다.",
  "vertical-writing": "세로쓰기 책은 가져올 수 없습니다.",
  "file-empty": EMPTY_FILE,
  "not-epub": NOT_EPUB,
  "bad-container": NOT_EPUB,
  "file-too-large": BOOK_TOO_LARGE,
  "zip-too-large": BOOK_TOO_LARGE,
  "zip-too-many-entries": BOOK_TOO_LARGE,
  "zip-too-compressed": BOOK_TOO_LARGE,
  "document-too-large": BOOK_TOO_LONG,
  "text-too-large": BOOK_TOO_LONG,
  "chapters-too-large": BOOK_TOO_LONG,
  "too-many-chapters": BOOK_TOO_LONG,
  "no-chapters": "읽을 수 있는 챕터가 없습니다.",
  "opf-remote-resource": "인터넷에 있는 파일을 불러오는 책이라 가져올 수 없습니다.",
  "zip-corrupt": BROKEN_BOOK,
  "zip-duplicate-path": BROKEN_BOOK,
  "zip-unsafe-path": BROKEN_BOOK,
  "zip-unsupported": BROKEN_BOOK,
  "opf-malformed": BROKEN_BOOK,
  "opf-unsafe-path": BROKEN_BOOK,
  "xml-malformed": BROKEN_BOOK,
  "xml-doctype": BROKEN_BOOK,
  "xml-entity": BROKEN_BOOK,
  "file-quota-exceeded": QUOTA_EXCEEDED,
  "upload-not-finished": "올리기가 끝나지 않았습니다. 다시 골라 주세요.",
  "source-changed": IMPORT_FAILED,
  "source-unreadable": IMPORT_FAILED,
  "deadline-exceeded": IMPORT_FAILED,
  "worker-unreachable": IMPORT_FAILED,
  "worker-never-claimed": IMPORT_FAILED,
  "worker-failed": IMPORT_FAILED,
  "internal-error": IMPORT_FAILED,
  "worker-not-configured": "지금은 가져올 수 없습니다.",
  // 내보내기에서만 나온다.
  "project-trashed": IMPORT_FAILED,
};

const BOOK_CHANGED = "내보내는 동안 책이 바뀌었습니다. 다시 내보내 주세요.";
const EXPORT_FAILED = "내보내지 못했습니다. 잠시 뒤에 다시 시도해 주세요.";

const EXPORT_FAILURES: Record<ExportFailure, string> = {
  "missing-title": MISSING_TITLE,
  "missing-language": MISSING_LANGUAGE,
  "no-chapters": NOTHING_TO_EXPORT,
  "file-quota-exceeded": QUOTA_EXCEEDED,
  "invalid-language": "책의 언어가 올바르지 않습니다.",
  "missing-chapter": BOOK_CHANGED,
  "missing-image": BOOK_CHANGED,
  "missing-cover": BOOK_CHANGED,
  "asset-unavailable": BOOK_CHANGED,
  "unsupported-asset": "책에 쓸 수 없는 이미지가 있습니다.",
  "project-trashed": "책이 휴지통으로 옮겨져 멈췄습니다.",
  "deadline-exceeded": EXPORT_FAILED,
  "worker-unreachable": EXPORT_FAILED,
  "worker-never-claimed": EXPORT_FAILED,
  "worker-failed": EXPORT_FAILED,
  "worker-not-configured": "지금은 내보낼 수 없습니다.",
  // 가져오기에서만 나온다.
  "file-empty": EXPORT_FAILED,
  "upload-not-finished": EXPORT_FAILED,
};

/** 서버가 `field` 로 주는 이름을 책 정보의 칸 이름으로 바꾼다(`packages/backend/convex/lib/bookFields.ts`). */
const FIELD_NAMES: Record<string, string> = {
  title: "제목",
  language: "언어",
  author: "저자",
  publisher: "출판사",
  isbn: "ISBN",
  description: "소개",
  subjects: "주제",
  contributors: "기여자",
  "contributors.name": "기여자 이름",
  "contributors.role": "기여자 역할",
  "clip.name": "상용구 이름",
};

/** 던져진 오류의 코드. 서버가 준 코드가 아니면 `null` 이다. */
export function errorCode(error: unknown): ErrorCode | null {
  const code = error instanceof ConvexError ? stringIn(error.data, "code") : undefined;
  return code !== undefined && isIn(ERRORS, code) ? code : null;
}

/** 던져진 오류의 문구. 원래 오류의 글과 코드는 보이지 않는다. */
export function errorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code === null || !(error instanceof ConvexError)) {
    return UNKNOWN_ERROR;
  }
  return codeMessage(code, detailsOf(error.data));
}

/** 답이나 저장 상태로 온 코드의 문구. */
export function codeMessage(code: ErrorCode, details: ErrorDetails = {}): string {
  const message = ERRORS[code];
  return typeof message === "string" ? message : message(details);
}

export const importFailureMessage = (code: string): string =>
  isIn(IMPORT_FAILURES, code) ? IMPORT_FAILURES[code] : UNKNOWN_ERROR;

export const exportFailureMessage = (code: string): string =>
  isIn(EXPORT_FAILURES, code) ? EXPORT_FAILURES[code] : UNKNOWN_ERROR;

const isIn = <Table extends object>(table: Table, key: PropertyKey): key is keyof Table =>
  Object.hasOwn(table, key);

function detailsOf(data: unknown): ErrorDetails {
  const field = stringIn(data, "field");
  const ids = valueIn(data, "ids");
  return {
    ...(field !== undefined && { field }),
    ...(Array.isArray(ids) && { imageCount: ids.length }),
  };
}

function valueIn(data: unknown, key: string): unknown {
  return typeof data === "object" && data !== null
    ? (data as Record<string, unknown>)[key]
    : undefined;
}

function stringIn(data: unknown, key: string): string | undefined {
  const value = valueIn(data, key);
  return typeof value === "string" ? value : undefined;
}

const fieldName = (field: string | undefined): string => FIELD_NAMES[field ?? ""] ?? "입력한 글";

const DAY = 24 * 60 * 60 * 1000;

const HOUR_FORMAT = { hour: "numeric", minute: "numeric" } as const;

/** 내보내기의 횟수를 다시 세는 UTC 0시를 이 기기의 시각으로 적는다. 한국에서는 「오전 9시」다. */
function resetTime(): string {
  const parts = new Intl.DateTimeFormat("ko-KR", HOUR_FORMAT).formatToParts(
    Math.ceil(Date.now() / DAY) * DAY,
  );
  const part = (name: Intl.DateTimeFormatPartTypes): string =>
    parts.find(({ type }) => type === name)?.value ?? "";
  const minute = part("minute");
  return `${part("dayPeriod")} ${part("hour")}시${minute === "00" ? "" : ` ${minute}분`}`;
}
