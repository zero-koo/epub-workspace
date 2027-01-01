/** 색 토큰이 docs/SCREENS.md §2 와 같고 읽을 만큼 진한지, 토큰이 아닌 색은 쓸 수 없는지 본다. */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { BOOK_COLORS } from "@epub/backend/convex/lib/bookColors.js";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { tableIn } from "./markdownTable.js";

type Screen = "light" | "dark";

const CSS = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
const TOKEN = /--color-(?<name>[a-z-]+): light-dark\((?<light>#\w{6}), (?<dark>#\w{6})\);/gu;
const BOOK = /\[data-book-color="(?<name>[a-z]+)"\] \{(?<body>[^}]*)\}/gu;

type Tokens = ReadonlyMap<string, Record<Screen, string>>;
const tokensIn = (css: string): Tokens =>
  new Map(
    [...css.matchAll(TOKEN)].map(({ groups: { name = "", light = "", dark = "" } = {} }) => [
      name,
      { light, dark },
    ]),
  );
const [THEME = "", RULES = ""] = CSS.split("@layer base");
const TOKENS = tokensIn(THEME);
/** 책의 색마다 바꾸는 토큰. 색을 모를 때의 `unknown` 에는 값이 없다. */
const BOOKS = new Map(
  [...RULES.matchAll(BOOK)]
    .map(({ groups: { name = "", body = "" } = {} }) => [name, tokensIn(body)] as const)
    .filter(([, tokens]) => tokens.size > 0),
);

function hex(name: string, screen: Screen, tokens = TOKENS): string {
  const token = tokens.get(name) ?? TOKENS.get(name);
  if (token === undefined) {
    throw new Error(`${name} 토큰이 없다`);
  }
  return token[screen];
}

const tableOf = (header: string) =>
  tableIn("SCREENS.md", header).map((row) => row.map((cell) => cell.replaceAll("`", "")));

function linear(color: string): [red: number, green: number, blue: number] {
  const at = (index: number) => {
    const channel = Number.parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return [at(1), at(3), at(5)];
}

/** https://www.w3.org/TR/WCAG21/#dfn-relative-luminance */
function luminance(color: string): number {
  const [red, green, blue] = linear(color);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** 문서처럼 셋째 자리에서 버린다. */
function contrast(over: string, under: string, screen: Screen, tokens = TOKENS): number {
  const both = [luminance(hex(over, screen, tokens)), luminance(hex(under, screen, tokens))];
  return Math.floor(((Math.max(...both) + 0.05) / (Math.min(...both) + 0.05)) * 100) / 100;
}

/** 눈에 다르게 보이는 만큼. OKLab 의 거리이고 0.02 쯤부터 나란히 놓으면 다르게 보인다. https://bottosson.github.io/posts/oklab/ */
function difference(one: string, other: string): number {
  const lab = (color: string) => {
    const [r, g, b] = linear(color);
    const l = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b);
    const m = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b);
    const s = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b);
    return [
      0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s,
      1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s,
      0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s,
    ] as const;
  };
  const [from, to] = [lab(one), lab(other)];
  return Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
}

/** §2.2 의 앞의 두 표를 한 칸씩 편다. */
function pairsOf(screen: Screen, header: string) {
  const [head = [], ...rows] = tableOf(header);
  return rows.flatMap(([over = "", ...ratios]) =>
    ratios.map((ratio, at) => ({ screen, over, under: head[at + 1] ?? "", ratio: Number(ratio) })),
  );
}

const PAIRS = [...pairsOf("light", "밝은 화면"), ...pairsOf("dark", "어두운 화면")];

/** 「그 밖의 짝」 표의 말을 토큰으로 옮긴 것. */
const OTHER_PAIRS: Record<string, [over: string, under: string]> = {
  "primary 위의 on-primary": ["on-primary", "primary"],
  "danger-bg 위의 danger": ["danger", "danger-bg"],
  "warning-bg 위의 warning": ["warning", "warning-bg"],
  "success-bg 위의 success": ["success", "success-bg"],
  "found 위의 원고 글": ["text", "found"],
  "found-current 위의 글(언제나 어두운 글)": ["on-found-current", "found-current"],
  "removed-bg 위의 removed": ["removed", "removed-bg"],
  "added-bg 위의 added": ["added", "added-bg"],
};

describe("색 토큰", () => {
  it("값이 docs/SCREENS.md §2.1 의 표와 같다", () => {
    const documented = tableOf("이름")
      .slice(1)
      .flatMap(([names = "", , light = "", dark = ""]) =>
        names.split(" / ").map((name, at) => [
          name,
          {
            light: light.split(" / ")[at]?.toLowerCase(),
            dark: dark.split(" / ")[at]?.toLowerCase(),
          },
        ]),
      );
    expect(Object.fromEntries(TOKENS)).toEqual(Object.fromEntries(documented));
  });

  it.each(PAIRS)("$screen: $under 위의 $over 는 $ratio", ({ screen, over, under, ratio }) => {
    expect(contrast(over, under, screen)).toBe(ratio);
    expect(ratio).toBeGreaterThanOrEqual(over === "control" ? 3 : 4.5);
  });

  it("그 밖의 짝도 §2.2 의 값과 같고 4.5 를 넘는다", () => {
    const rows = tableOf("그 밖의 짝").slice(1);
    expect(rows.map(([name]) => name)).toEqual(Object.keys(OTHER_PAIRS));

    for (const [name = "", light, dark] of rows) {
      const [over, under] = OTHER_PAIRS[name]!;
      const ratios = [contrast(over, under, "light"), contrast(over, under, "dark")];
      expect(ratios, name).toEqual([Number(light), Number(dark)]);
      expect(Math.min(...ratios), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(["bg", "panel", "selected", "preview"])("초점 테두리는 %s 에서 3 을 넘는다", (under) => {
    expect(contrast("focus", under, "light")).toBeGreaterThanOrEqual(3);
    expect(contrast("focus", under, "dark")).toBeGreaterThanOrEqual(3);
  });
});

describe("책의 색", () => {
  const screens: Screen[] = ["light", "dark"];
  const each = [...BOOKS].flatMap(([book, tokens]) =>
    screens.map((screen) => ({ book, screen, tokens })),
  );

  it("저장할 수 있는 이름마다 값이 있고 docs/SCREENS.md §2.1 의 표와 같다", () => {
    const [[, ...names] = [], ...rows] = tableOf("책의 색");
    const documented = rows.map(([book = "", ...cells]) => [
      book,
      cells.map((cell, at) => [names[at], ...cell.toLowerCase().split(" / ")]),
    ]);
    const styled = [...BOOKS].map(([book, tokens]) => [
      book,
      [...tokens].map(([name, { light, dark }]) => [name, light, dark]),
    ]);

    expect(styled).toEqual(documented);
    expect([...BOOKS.keys()]).toEqual(BOOK_COLORS);
  });

  /** 글은 4.5, 요소는 3 을 넘어야 한다. 집필 화면에서 겹치는 짝을 모두 적는다. */
  const overs = {
    ...{ text: 4.5, muted: 4.5, danger: 4.5, warning: 4.5, success: 4.5, primary: 4.5 },
    ...{ control: 3, focus: 3 },
  };
  const painted = [
    ...Object.entries(overs).flatMap(([over, least]) =>
      ["panel", "selected"].map((under) => ({ over, under, least })),
    ),
    { over: "primary", under: "bg", least: 4.5 },
    { over: "on-primary", under: "primary", least: 4.5 },
  ];

  it.each(each)("$book $screen: 모든 짝이 기준을 넘는다", ({ screen, tokens }) => {
    for (const { over, under, least } of painted) {
      const ratio = contrast(over, under, screen, tokens);
      expect(ratio, `${under} 위의 ${over}`).toBeGreaterThanOrEqual(least);
    }
  });

  it("짝마다 가장 낮은 값이 docs/SCREENS.md §2.2 의 표와 같다", () => {
    const lowest = painted.map(({ over, under }) => [
      `${under} 위의 ${over}`,
      ...screens.map((screen) =>
        Math.min(...[...BOOKS.values()].map((tokens) => contrast(over, under, screen, tokens))),
      ),
    ]);
    const documented = tableOf("책의 색에서 가장 낮은 값")
      .slice(1)
      .map(([name, ...ratios]) => [name, ...ratios.map(Number)]);

    expect(documented).toEqual(lowest);
  });

  it.each(each)("$book $screen: 뜻이 있는 색과 눈에 띄게 다르다", ({ screen, tokens }) => {
    for (const name of ["danger", "warning", "success", "found", "found-current", "focus"]) {
      const distance = difference(hex("primary", screen, tokens), hex(name, screen));
      expect(distance, name).toBeGreaterThan(0.065);
    }
  });

  it("원고의 바탕과 뜻이 있는 색은 바꾸지 않는다", () => {
    for (const tokens of BOOKS.values()) {
      expect([...tokens.keys()]).toEqual(["primary", "panel", "selected", "line"]);
    }
  });
});

describe("Tailwind", () => {
  const require = createRequire(import.meta.url);

  async function cssFor(classes: string[]): Promise<string> {
    const { build } = await compile(CSS, {
      loadStylesheet: async (id, base) => {
        const path = require.resolve(id === "tailwindcss" ? "tailwindcss/index.css" : id);
        return await Promise.resolve({ path, base, content: readFileSync(path, "utf8") });
      },
    });
    return build(classes);
  }

  it("토큰이 아닌 색의 클래스는 CSS 가 만들어지지 않는다", async () => {
    const css = await cssFor(["text-red-500", "bg-white", "border-zinc-200", "text-danger"]);

    expect(css).toContain(".text-danger");
    expect(css).not.toContain("red-500");
    expect(css).not.toContain("bg-white");
    expect(css).not.toContain("zinc-200");
  });
});
