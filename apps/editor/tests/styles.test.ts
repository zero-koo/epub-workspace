/** 색 토큰이 docs/SCREENS.md §2 와 같고 읽을 만큼 진한지, 토큰이 아닌 색은 쓸 수 없는지 본다. */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { tableIn } from "./markdownTable.js";

type Screen = "light" | "dark";

const CSS = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
const TOKEN = /--color-(?<name>[a-z-]+): light-dark\((?<light>#\w{6}), (?<dark>#\w{6})\);/gu;
const TOKENS = new Map(
  [...CSS.matchAll(TOKEN)].map(({ groups: { name = "", light = "", dark = "" } = {} }) => [
    name,
    { light, dark },
  ]),
);

function hex(name: string, screen: Screen): string {
  const token = TOKENS.get(name);
  if (token === undefined) {
    throw new Error(`${name} 토큰이 없다`);
  }
  return token[screen];
}

const tableOf = (header: string) =>
  tableIn("SCREENS.md", header).map((row) => row.map((cell) => cell.replaceAll("`", "")));

/** https://www.w3.org/TR/WCAG21/#dfn-relative-luminance */
function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** 문서처럼 셋째 자리에서 버린다. */
function contrast(over: string, under: string, screen: Screen): number {
  const both = [luminance(hex(over, screen)), luminance(hex(under, screen))];
  return Math.floor(((Math.max(...both) + 0.05) / (Math.min(...both) + 0.05)) * 100) / 100;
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
