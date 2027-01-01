import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { describe, expect, it } from "vitest";
import { colorOfPixels, looksOf } from "./palette.js";

/** `#rrggbb` 나 `#rrggbbaa` 를 점 여러 개로 편다. */
const pixels = (...areas: [color: string, count: number][]) =>
  new Uint8ClampedArray(
    areas.flatMap(([color, count]) => {
      const channels = [1, 3, 5, 7].map((at) =>
        Number.parseInt(color.slice(at, at + 2) || "ff", 16),
      );
      return Array.from({ length: count }, () => channels).flat();
    }),
  );

describe("표지에서 고르는 색", () => {
  it.each([
    ["빨강", "#d32f2f", "rose"],
    ["분홍", "#f48fb1", "rose"],
    ["주황", "#e9a23b", "cocoa"],
    ["갈색", "#7a3d1c", "cocoa"],
    ["연두", "#7cb342", "moss"],
    ["초록", "#2f6b3a", "moss"],
    ["청록", "#0f8a8a", "teal"],
    ["하늘", "#29b6f6", "ocean"],
    ["파랑", "#1976d2", "blue"],
    ["남색", "#1f2a55", "indigo"],
    ["보라", "#7e57c2", "violet"],
    ["자주", "#ab47bc", "plum"],
  ])("%s(%s)은 %s", (_, hex, name) => {
    expect(colorOfPixels(pixels([hex, 10]))).toBe(name);
  });

  it("흰 바탕보다 그림의 색을, 그림에서는 넓고 진한 색을 고른다", () => {
    expect(colorOfPixels(pixels(["#ffffff", 70], ["#1f2a55", 25], ["#ffe3a3", 5]))).toBe("indigo");
  });

  it.each([
    ["흰색", pixels(["#ffffff", 10])],
    ["검정", pixels(["#000000", 10])],
    ["흑백에 작은 빨간 도장", pixels(["#dddddd", 60], ["#222222", 38], ["#d32f2f", 2])],
  ])("무채색인 표지(%s)는 먹색이다", (_, cover) => {
    expect(colorOfPixels(cover)).toBe("ink");
  });

  it.each([
    ["투명한 그림", pixels(["#d32f2f00", 10])],
    ["빈 그림", pixels()],
  ])("보이는 점이 없으면(%s) 고르지 않는다", (_, cover) => {
    expect(colorOfPixels(cover)).toBeNull();
  });
});

describe("표지가 없는 책", () => {
  // 실제 Convex 의 id 모양. 아홉 색과 세 도형이 모두 있다. 여기 적힌 답이 바뀌면 이미 있는 책의 색이나 도형이 바뀐다.
  it.each([
    ["k84tm4zxsvtvfx8etswpf53chv9tk2ht", { color: "rose", shape: "arcs" }],
    ["ke017wcjwpmfx4r0f44gxt4ea831n43t", { color: "cocoa", shape: "bands" }],
    ["krpdpjcs009v38d18dhtjqf3qznycntc", { color: "moss", shape: "tiles" }],
    ["kvhypv77j2cxyczgekn09gkbnkt2gn78", { color: "teal", shape: "arcs" }],
    ["kv6c9n3108sa2nz1282pzsscregkvsd2", { color: "ocean", shape: "bands" }],
    ["k3qeq06j73fxfdh6pec0mt9q0b15774b", { color: "blue", shape: "tiles" }],
    ["kwm2bkrx50z04t4h2azb91pmce8w6nwz", { color: "indigo", shape: "arcs" }],
    ["ksf0432n618t7xazmbr08wsj039j253j", { color: "violet", shape: "bands" }],
    ["kh8a8b419mmphgzxtw1rr0czrs22pg9d", { color: "plum", shape: "tiles" }],
  ])("%s 는 언제나 %o", (id, looks) => {
    expect(looksOf(id as Id<"projects">)).toEqual(looks);
  });

  it("색과 도형이 고루 나온다", () => {
    const looks = Array.from({ length: 2000 }, (_, at) => looksOf(`k${at}x` as Id<"projects">));
    const counts = Object.values(Object.groupBy(looks, ({ color, shape }) => `${color} ${shape}`));
    expect(counts).toHaveLength(27);
    expect(Math.min(...counts.map((same) => same?.length ?? 0))).toBeGreaterThan(30);
  });
});
