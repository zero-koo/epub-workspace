/** 책의 색 고르기(docs/SCREENS.md §2.1, ADR-0028). 색마다의 값은 `styles.css` 에 있다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookColor } from "@epub/backend/convex/lib/bookColors.js";

/**
 * 표지의 색상마다 가장 가까운 것을 고를 자리(OKLCH 의 각도). 화면의 값과 조금 다르다. 화면의 색은 위험과 경고에서 떨어뜨려
 * 놓았고, 여기서는 빨강이 `rose` 로, 주황이 `cocoa` 로 가게 한다.
 */
const HUES: Choices<{ name: BookColor; hue: number }> = [
  { name: "rose", hue: 8 },
  { name: "cocoa", hue: 56 },
  { name: "moss", hue: 122 },
  { name: "teal", hue: 200 },
  { name: "ocean", hue: 228 },
  { name: "blue", hue: 252 },
  { name: "indigo", hue: 276 },
  { name: "violet", hue: 303 },
  { name: "plum", hue: 335 },
];

/** 이보다 흐린 점은 색이 아니라 회색으로 친다. */
const MIN_CHROMA = 0.03;
/** 점마다의 진하기를 평균해 이보다 옅으면 무채색 표지다. 흑백 그림에 작은 도장 하나가 있는 것도 그렇다. */
const MIN_MEAN_CHROMA = 0.015;
const OPAQUE = 128;

/**
 * RGBA 가 이어진 점에서 표지의 색을 고른다. 점마다 가장 가까운 색에 진하기만큼 표를 준다. 보이는 점이 없으면 `null` 이다.
 * 끝이 잘린 파일을 브라우저가 빈 그림으로 열 때가 그렇다.
 */
export function colorOfPixels(pixels: Uint8ClampedArray): BookColor | null {
  const votes = new Map<BookColor, number>();
  let opaque = 0;
  let total = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = pixels.subarray(at, at + 4);
    if (alpha < OPAQUE) {
      continue;
    }
    opaque += 1;
    const { chroma, hue } = hueOf(red, green, blue);
    if (chroma >= MIN_CHROMA) {
      const name = nearest(hue);
      votes.set(name, (votes.get(name) ?? 0) + chroma);
      total += chroma;
    }
  }
  if (opaque === 0) {
    return null;
  }
  const [winner] = [...votes].sort(([, a], [, b]) => b - a);
  return winner === undefined || total / opaque < MIN_MEAN_CHROMA ? "ink" : winner[0];
}

function nearest(hue: number): BookColor {
  const distance = (choice: { hue: number }) => {
    const turn = Math.abs(hue - choice.hue);
    return Math.min(turn, 360 - turn);
  };
  return HUES.reduce((best, each) => (distance(each) < distance(best) ? each : best)).name;
}

/** sRGB 를 OKLab 으로 옮긴 각도와 진하기. https://bottosson.github.io/posts/oklab/ */
function hueOf(red: number, green: number, blue: number): { chroma: number; hue: number } {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const l = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
  const m = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
  const s = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
  const a = 1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s;
  const yellow = 0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s;
  return {
    chroma: Math.hypot(a, yellow),
    hue: ((Math.atan2(yellow, a) * 180) / Math.PI + 360) % 360,
  };
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export type Shape = "arcs" | "bands" | "tiles";
const SHAPES: Choices<Shape> = ["arcs", "bands", "tiles"];

/** 표지가 없는 책의 색과 도형. id 에서만 나오므로 어느 기기에서나 같다. 무채색은 고르지 않는다. */
export function looksOf(projectId: Id<"projects">): { color: BookColor; shape: Shape } {
  const seed = hash(projectId);
  return { color: pick(HUES, seed).name, shape: pick(SHAPES, Math.floor(seed / HUES.length)) };
}

type Choices<Item> = readonly [Item, ...Item[]];

const pick = <Item>(choices: Choices<Item>, seed: number): Item =>
  choices[seed % choices.length] ?? choices[0];

/** 이것이나 `HUES`, `SHAPES` 의 수와 차례를 바꾸면 표지가 없는 책의 색이 모두 바뀐다. */
const hash = (text: string): number =>
  Array.from(text).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7);
