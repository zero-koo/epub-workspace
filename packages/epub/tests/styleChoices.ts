import {
  BODY_ALIGNS,
  type BookStyle,
  SCENE_BREAKS,
  STYLE_RANGES,
  TITLE_ALIGNS,
} from "../src/bookStyle.js";

const valuesOf = ({ min, max, step }: (typeof STYLE_RANGES)[keyof typeof STYLE_RANGES]) =>
  Array.from({ length: Math.round((max - min) / step) + 1 }, (_, at) =>
    Number((min + at * step).toFixed(2)),
  );

const lineHeights = valuesOf(STYLE_RANGES.lineHeight);
const gaps = valuesOf(STYLE_RANGES.paragraphGap);
const indents = valuesOf(STYLE_RANGES.indent);
const sizes = valuesOf(STYLE_RANGES.size);
const spaces = valuesOf(STYLE_RANGES.spaceAbove);

const nth = <Value>(values: readonly Value[], at: number): Value =>
  values[at % values.length] as Value;

/** 화면에서 고를 수 있는 값이 저마다 한 번은 들어 있는 스타일들. */
export const EVERY_CHOICE: readonly BookStyle[] = sizes.map((size, at) => ({
  body: {
    lineHeight: nth(lineHeights, at),
    paragraphGap: nth(gaps, at),
    indent: nth(indents, at),
    align: nth(BODY_ALIGNS, at),
  },
  title: { align: nth(TITLE_ALIGNS, at), size, spaceAbove: nth(spaces, at) },
  sceneBreak: nth(SCENE_BREAKS, at),
}));
