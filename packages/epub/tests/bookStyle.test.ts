// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BASIC_STYLE,
  BODY_ALIGNS,
  type BookStyle,
  bookStyleCss,
  isBookStyle,
  isSameStyle,
  PAPER_BOOK_STYLE,
  SCENE_BREAKS,
  STYLE_RANGES,
  TITLE_ALIGNS,
  WEB_NOVEL_STYLE,
} from "../src/bookStyle.js";
import { EVERY_CHOICE } from "./styleChoices.js";

const styled = (change: {
  body?: Partial<BookStyle["body"]>;
  title?: Partial<BookStyle["title"]>;
  sceneBreak?: BookStyle["sceneBreak"];
}): BookStyle => ({
  body: { ...BASIC_STYLE.body, ...change.body },
  title: { ...BASIC_STYLE.title, ...change.title },
  sceneBreak: change.sceneBreak ?? BASIC_STYLE.sceneBreak,
});

it("「기본」은 책 스타일이 생기기 전에 내보내던 CSS 와 글자까지 같다", async () => {
  const before = await readFile(resolve(import.meta.dirname, "basicStyle.css.txt"), "utf8");
  expect(bookStyleCss(BASIC_STYLE)).toBe(before);
});

describe("isBookStyle", () => {
  it("화면에서 고를 수 있는 값을 모두 받는다", () => {
    const styles = [BASIC_STYLE, WEB_NOVEL_STYLE, PAPER_BOOK_STYLE, ...EVERY_CHOICE];
    expect(styles.filter((style) => !isBookStyle(style))).toEqual([]);
    expect(new Set(styles.map(({ body }) => body.align))).toEqual(new Set(BODY_ALIGNS));
    expect(new Set(styles.map(({ title }) => title.align))).toEqual(new Set(TITLE_ALIGNS));
    expect(new Set(styles.map(({ sceneBreak }) => sceneBreak))).toEqual(new Set(SCENE_BREAKS));
  });

  it.each(["lineHeight", "paragraphGap", "indent"] as const)("%s 의 범위를 본다", (field) => {
    const { min, max } = STYLE_RANGES[field];
    for (const value of [min, max]) {
      expect(isBookStyle(styled({ body: { [field]: value } }))).toBe(true);
    }
    for (const value of [min - 0.01, max + 0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isBookStyle(styled({ body: { [field]: value } }))).toBe(false);
    }
  });

  it.each(["size", "spaceAbove"] as const)("제목의 %s 범위를 본다", (field) => {
    const { min, max } = STYLE_RANGES[field];
    for (const value of [min, max]) {
      expect(isBookStyle(styled({ title: { [field]: value } }))).toBe(true);
    }
    for (const value of [min - 0.01, max + 0.01, Number.NaN]) {
      expect(isBookStyle(styled({ title: { [field]: value } }))).toBe(false);
    }
  });

  it.each([
    undefined,
    null,
    "body { color: red }",
    {},
    { ...BASIC_STYLE, body: null },
    { ...BASIC_STYLE, sceneBreak: '"; } body { display: none } x { content: "' },
    { ...BASIC_STYLE, body: { ...BASIC_STYLE.body, lineHeight: "1.8; color: red" } },
    { ...BASIC_STYLE, title: { ...BASIC_STYLE.title, align: "toString" } },
  ])("모양이 다른 값은 받지 않는다: %j", (value) => {
    expect(isBookStyle(value)).toBe(false);
  });

  it("나중에 늘어난 필드가 있어도 받는다", () => {
    expect(
      isBookStyle({ ...BASIC_STYLE, body: { ...BASIC_STYLE.body, font: "serif" }, later: 1 }),
    ).toBe(true);
  });
});

it("필드의 순서가 달라도 같은 스타일이고, 값이 하나라도 다르면 다르다", () => {
  const { body, title, sceneBreak } = WEB_NOVEL_STYLE;
  expect(isSameStyle(WEB_NOVEL_STYLE, { sceneBreak, title, body })).toBe(true);
  const sheets = new Set([...EVERY_CHOICE, BASIC_STYLE].map(bookStyleCss));
  expect(sheets.size).toBe(EVERY_CHOICE.length + 1);
});

it("장면 전환의 글자가 나오지 않아도 문단 사이보다 넓은 자리가 남는다", () => {
  const heightOf = (style: BookStyle) =>
    Number(/hr \{\n {2}height: (?<em>[\d.]+)em/u.exec(bookStyleCss(style))?.groups?.em);
  for (const sceneBreak of ["stars", "diamond", "blank"] as const) {
    for (const lineHeight of [STYLE_RANGES.lineHeight.min, STYLE_RANGES.lineHeight.max]) {
      const paragraphGap = STYLE_RANGES.paragraphGap.max;
      const style = styled({ body: { lineHeight, paragraphGap }, sceneBreak });
      const margins = sceneBreak === "blank" ? 0 : 2.8;
      const gap = /p \+ p \{\n {2}margin-top: (?<em>[\d.]+)em/u.exec(bookStyleCss(style));
      expect(heightOf(style) + margins).toBeGreaterThan(Number(gap?.groups?.em) + 1);
    }
  }
});
