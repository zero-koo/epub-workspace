/**
 * 책 스타일과 그것으로 만드는 CSS(ADR-0030). 미리보기와 내보내기가 이 함수 하나를 써야 작가가 본 대로 내보내진다(ADR-0004).
 * 브라우저와 Convex 가 `@epub/epub/book-style` 로 가져다 쓰므로 이 파일은 아무것도 import 하지 않는다.
 *
 * 글꼴, 본문의 글자 크기, 색은 독자가 리더 앱에서 고르게 정하지 않는다.
 */

/** `start` 는 정하지 않고 리더 앱에 맡긴다. */
export const BODY_ALIGNS = ["start", "left", "justify"] as const;
export const TITLE_ALIGNS = ["left", "center"] as const;
export const SCENE_BREAKS = ["line", "stars", "diamond", "blank"] as const;

/** 책 한 권의 조판. 고른 값을 그대로 저장하므로, 미리 만든 스타일을 나중에 고쳐도 이미 쓴 책은 바뀌지 않는다. */
export interface BookStyle {
  body: {
    /** 글자 크기의 배수. */
    lineHeight: number;
    /** 줄의 수. 한 줄의 높이는 `GAP_LINE` 을 본다. */
    paragraphGap: number;
    /** 글자의 수. */
    indent: number;
    align: (typeof BODY_ALIGNS)[number];
  };
  /** 본문의 제목 1. */
  title: {
    align: (typeof TITLE_ALIGNS)[number];
    /** 본문 글자 크기의 배수. */
    size: number;
    /** 본문 글자 크기의 배수. */
    spaceAbove: number;
  };
  sceneBreak: (typeof SCENE_BREAKS)[number];
}

interface Range {
  min: number;
  max: number;
  /** 화면에서 한 번에 움직이는 양. */
  step: number;
}

export const STYLE_RANGES = {
  lineHeight: { min: 1.4, max: 2.4, step: 0.1 },
  paragraphGap: { min: 0, max: 2, step: 0.25 },
  indent: { min: 0, max: 2, step: 0.5 },
  size: { min: 1, max: 2.2, step: 0.1 },
  spaceAbove: { min: 0, max: 6, step: 1 },
} as const satisfies Record<string, Range>;

/**
 * 「기본」. 저장한 스타일이 없는 책과 가져온 책의 모양이다. 고치면 그 책들이 모두 바뀌므로 고치지 않는다.
 */
export const BASIC_STYLE: BookStyle = {
  body: { lineHeight: 1.8, paragraphGap: 0, indent: 1, align: "start" },
  title: { align: "left", size: 2, spaceAbove: 4 },
  sceneBreak: "line",
};

/** 「웹소설」. 새로 만드는 책이 이것으로 시작한다. */
export const WEB_NOVEL_STYLE: BookStyle = {
  body: { lineHeight: 1.9, paragraphGap: 1, indent: 0, align: "start" },
  title: { align: "left", size: 1.5, spaceAbove: 1 },
  sceneBreak: "stars",
};

/** 「종이책」. */
export const PAPER_BOOK_STYLE: BookStyle = {
  body: { lineHeight: 1.7, paragraphGap: 0, indent: 1, align: "justify" },
  title: { align: "center", size: 1.3, spaceAbove: 5 },
  sceneBreak: "diamond",
};

/** 밖에서 온 값을 검사한다. 모르는 필드는 지나친다. 나중에 필드가 늘어도 먼저 배포된 쪽이 나머지를 그대로 쓴다. */
export function isBookStyle(value: unknown): value is BookStyle {
  const { body, title, sceneBreak } = fieldsOf(value);
  const { lineHeight, paragraphGap, indent, align } = fieldsOf(body);
  const { size, spaceAbove, align: titleAlign } = fieldsOf(title);
  return (
    isWithin(STYLE_RANGES.lineHeight, lineHeight) &&
    isWithin(STYLE_RANGES.paragraphGap, paragraphGap) &&
    isWithin(STYLE_RANGES.indent, indent) &&
    isWithin(STYLE_RANGES.size, size) &&
    isWithin(STYLE_RANGES.spaceAbove, spaceAbove) &&
    isOneOf(BODY_ALIGNS, align) &&
    isOneOf(TITLE_ALIGNS, titleAlign) &&
    isOneOf(SCENE_BREAKS, sceneBreak)
  );
}

const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? { ...value } : {};

const isWithin = ({ min, max }: Range, value: unknown): boolean =>
  typeof value === "number" && value >= min && value <= max;

const isOneOf = (choices: readonly string[], value: unknown): boolean =>
  typeof value === "string" && choices.includes(value);

/** 같은 책이 나오는지. 서버가 준 객체는 필드의 순서가 다를 수 있다. */
export const isSameStyle = (one: BookStyle, other: BookStyle): boolean =>
  bookStyleCss(one) === bookStyleCss(other);

/** 문단 간격 한 줄은 글의 한 줄보다 낮다. 온전한 한 줄을 비우면 휴대폰에서 글이 너무 흩어진다. */
const GAP_LINE = 0.6;

/** 모든 챕터에 붙는 스타일시트. `BASIC_STYLE` 이면 책 스타일이 생기기 전에 내보내던 것과 글자까지 같다. */
export function bookStyleCss({ body, title, sceneBreak }: BookStyle): string {
  const gap = body.paragraphGap * body.lineHeight * GAP_LINE;
  return `body {
  line-height: ${rounded(body.lineHeight)};
  word-break: keep-all;
  overflow-wrap: break-word;
}

p {
  margin: 0;
  text-indent: ${em(body.indent)};
${BODY_ALIGN_CSS[body.align]}}

${gap === 0 ? "" : `p + p {\n  margin-top: ${em(gap)};\n}\n\n`}h1, h2, h3 {
  margin: 2em 0 1em;
  line-height: 1.4;
  break-after: avoid;
}

${titleCss(title)}${sceneBreakCss(sceneBreak, body.lineHeight, gap)}
blockquote {
  margin: 1em 2em;
}

${apartFromBodyCss(body.indent, gap)}ul, ol {
  margin: 1em 0;
  padding-left: 2em;
}

sub, sup {
  line-height: 0;
}

.align-left {
  text-align: left;
}

.align-center {
  text-align: center;
  text-indent: 0;
}

.align-right {
  text-align: right;
  text-indent: 0;
}

.align-justify {
  text-align: justify;
}

${body.align === "justify" ? ".align-left, .align-center, .align-right {\n  word-break: keep-all;\n}\n\n" : ""}li > p, figcaption, aside p {
  text-indent: 0;
}

figure {
  margin: 1em 0;
  text-align: center;
  break-inside: avoid;
}

img {
  max-width: 100%;
  max-height: 90vh;
}

figcaption, aside {
  font-size: 0.85em;
}

aside {
  margin: 1em 0;
}

rt {
  font-size: 0.5em;
}
`;
}

/** 양쪽을 맞추며 어절을 지키면 낱말 사이가 크게 벌어진다. */
const BODY_ALIGN_CSS: Record<BookStyle["body"]["align"], string> = {
  start: "",
  left: "  text-align: left;\n",
  justify: "  text-align: justify;\n  word-break: normal;\n",
};

/** 제목 1 이 「기본」의 크기일 때 브라우저가 그리는 제목 2 와 3 의 크기. */
const SMALLER_TITLES = { h2: 1.5, h3: 1.17 };

/** 제목 1 을 줄인 만큼 줄여, 제목 1 이 더 작아지지 않는다. */
const follow = (basicSize: number, size: number): number =>
  1 + ((basicSize - 1) * (size - 1)) / (BASIC_STYLE.title.size - 1);

/** `em` 은 제목의 글자 크기를 따르므로 나눠 적는다. */
function titleCss(title: BookStyle["title"]): string {
  const { align, size, spaceAbove } = title;
  const basic = BASIC_STYLE.title;
  if (align === basic.align && size === basic.size && spaceAbove === basic.spaceAbove) {
    return "";
  }
  return `h1 {
  margin-top: ${em(spaceAbove / size)};
  font-size: ${em(size)};
  text-align: ${align};
}

h2 {
  font-size: ${em(follow(SMALLER_TITLES.h2, size))};
}

h3 {
  font-size: ${em(follow(SMALLER_TITLES.h3, size))};
}

`;
}

const LINE_CSS = `hr {
  width: 30%;
  margin: 2em auto;
  border: 0;
  border-top: 1px solid;
}
`;

/**
 * 모양이 무엇이든 높이를 준다. `::before` 를 그리지 못하는 리더 앱에서도 빈 자리로 장면이 바뀐 것이 보인다. `<hr>` 은
 * 숨기지 않으므로 화면 낭독기에는 언제나 구분선이다.
 */
function sceneBreakCss(shape: BookStyle["sceneBreak"], lineHeight: number, gap: number): string {
  switch (shape) {
    case "line":
      return LINE_CSS;
    case "stars":
      return markCss("\\ff0a\\3000\\ff0a\\3000\\ff0a", lineHeight);
    case "diamond":
      return markCss("\\25c6", lineHeight);
    case "blank":
      // 문단 간격보다 늘 한 줄은 넓다.
      return `hr {
  height: ${em(Math.max(2.6, lineHeight + gap))};
  margin: 0;
  border: 0;
}
`;
  }
}

/** 브라우저는 `<hr>` 의 글을 회색으로 그리고 넘치면 자른다. */
const markCss = (mark: string, lineHeight: number): string => `hr {
  height: ${em(lineHeight)};
  margin: 1.4em 0;
  border: 0;
  overflow: visible;
  color: inherit;
  text-align: center;
}

hr::before {
  content: "${mark}";
}
`;

/** 본문의 간격과 들여쓰기는 인용, 목록, 각주에 번지지 않는다. 인용의 첫 줄은 언제나 한 글자를 들여 쓴다. */
function apartFromBodyCss(indent: number, gap: number): string {
  const quote =
    indent === BASIC_STYLE.body.indent ? "" : "blockquote p {\n  text-indent: 1em;\n}\n\n";
  return gap === 0 ? quote : `${quote}blockquote p, li p, aside p {\n  margin-top: 0;\n}\n\n`;
}

const rounded = (value: number): number => Number(value.toFixed(3));
const em = (value: number): string => (rounded(value) === 0 ? "0" : `${rounded(value)}em`);
