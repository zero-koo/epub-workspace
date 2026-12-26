export type NonEmpty<T> = readonly [T, ...T[]];

export const isNonEmpty = <T>(items: readonly T[]): items is NonEmpty<T> => items.length > 0;

/** 책 안의 한 곳. 둘 다 퍼센트 인코딩을 푼 글자다. */
export interface TocTarget {
  /** 아카이브 루트에서 시작하는 경로. `readZip` 의 키와 같다. */
  readonly path: string;
  /** 파일 안의 `id`. 실제로 있는지는 읽을 때 확인하지 않는다. */
  readonly fragment?: string;
}

/** 누르면 이동하는 항목. */
export interface TocLink {
  readonly title: string;
  readonly target: TocTarget;
  readonly children: readonly TocEntry[];
}

/** 하위 항목을 묶는 제목. EPUB 3 은 갈 곳도 하위 항목도 없는 항목을 허락하지 않는다. */
export interface TocHeading {
  readonly title: string;
  readonly target?: undefined;
  readonly children: NonEmpty<TocEntry>;
}

export type TocEntry = TocLink | TocHeading;

/** EPUB 은 빈 목차를 허락하지 않는다. */
export type Toc = NonEmpty<TocEntry>;

export const XML_FORBIDDEN = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

const XML_SPACES = /[ \t\n\r]+/gu;

/** 제목을 한 줄로 만든다. XML 에 쓸 수 없는 글자가 하나라도 있으면 파일을 쓰지 못하므로 공백으로 바꾼다. */
export const cleanTitle = (title: string): string =>
  title.replaceAll(XML_FORBIDDEN, " ").replaceAll(XML_SPACES, " ").trim();
