import type { ImportWarning, ImportWarningCode } from "@epub/chapter";

export type BookWarningCode =
  | ImportWarningCode
  /** XML 이 깨졌거나 쓸 수 없는 문서라 챕터를 빈 채로 두었다. */
  | "chapter-broken"
  /** 챕터가 상한(docs/REQUIREMENTS.md §7.2)을 넘어 빈 채로 두었다. */
  | "chapter-too-large"
  /** 읽을 수 없는 바이트가 있어 그 글자를 `U+FFFD` 로 바꿨다. */
  | "text-damaged"
  /** 낭독(미디어 오버레이)을 뺐다. */
  | "media-overlay-removed"
  /** 고정된 쪽 배치를 화면에 맞춰 흐르게 바꿨다. */
  | "fixed-layout-removed"
  /** 오른쪽에서 왼쪽으로 넘기는 방향을 뺐다. */
  | "page-direction-removed"
  /** 스파인이 책에 없는 파일을 가리킨다. */
  | "chapter-missing"
  /** 스파인에 없어 읽는 순서를 모르는 문서를 뺐다. */
  | "document-skipped"
  /** 책에 없거나, WOFF2 로 읽히지 않는 폰트거나, 지원하지 않는 형식인 파일을 뺐다. */
  | "asset-skipped"
  /** 언어가 없거나 언어 태그가 아니어서 모른다는 뜻의 `und` 로 두었다. */
  | "language-unknown"
  /** 목차가 깨져 쓰지 않았다. */
  | "toc-unusable"
  /** 갈 곳이 없는 목차 항목을 빼거나 묶는 제목으로 바꿨다. */
  | "toc-link-broken";

/** 가져오기 경고 한 건. 원고 글자, 파일 이름, 주소를 담지 않는다. */
export interface BookWarning {
  code: BookWarningCode;
  /** `Book.chapters` 의 번호. 책 전체의 일이면 없다. */
  chapter?: number;
  /** 챕터 문서 안의 자리. `content` 를 따라간 번호다. */
  path?: ImportWarning["path"];
  /** 같은 일이 일어난 횟수. */
  count: number;
}

/** docs/ARCHITECTURE.md §5.1 */
const MAX_WARNINGS = 500;

/** 원고를 잃은 경고. 상한을 넘으면 나머지부터 뺀다. */
const LOSSES: ReadonlySet<BookWarningCode> = new Set([
  "chapter-broken",
  "chapter-too-large",
  "chapter-missing",
  "document-skipped",
  "text-damaged",
]);

/** 일어나지 않은 일을 빼고 상한까지만 남긴다. 원고를 잃은 경고가 앞에 온다. */
export function limitWarnings(all: readonly BookWarning[]): {
  warnings: BookWarning[];
  omittedWarnings: number;
} {
  const happened = all.filter(({ count }) => count > 0);
  const warnings = [
    ...happened.filter(({ code }) => LOSSES.has(code)),
    ...happened.filter(({ code }) => !LOSSES.has(code)),
  ].slice(0, MAX_WARNINGS);
  return { warnings, omittedWarnings: happened.length - warnings.length };
}
