import { array, assert, letrec, nat, property, record, string } from "fast-check";
import { expect, it } from "vitest";
import { type BookTocEntry, flattenToc, nestToc } from "../src/index.js";

const { toc } = letrec<{ toc: BookTocEntry[] }>((tie) => ({
  toc: array(
    record(
      { title: string(), chapter: nat(), children: tie("toc") },
      { requiredKeys: ["title", "children"] },
    ),
    { maxLength: 4 },
  ),
}));

it("읽는 순서대로 늘어놓고 깊이를 적는다", () => {
  const nested: BookTocEntry[] = [
    { title: "1부", children: [{ title: "1화", chapter: 0, children: [] }] },
    { title: "후기", chapter: 1, children: [] },
  ];

  expect(flattenToc(nested)).toEqual([
    { title: "1부", depth: 0 },
    { title: "1화", depth: 1, chapter: 0 },
    { title: "후기", depth: 0, chapter: 1 },
  ]);
});

it("늘어놓았다가 다시 겹치면 그대로다", async () => {
  await assert(
    property(toc, (nested) => {
      expect(nestToc(flattenToc(nested))).toEqual(nested);
    }),
  );
});
