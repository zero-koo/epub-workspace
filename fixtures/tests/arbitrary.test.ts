import { parseEpub } from "@epub/epub";
import { checkFixture } from "@epub/epub-validate/testing";
import { assert, property, sample } from "fast-check";
import { expect, it } from "vitest";
import { comparable } from "../src/comparable.js";
import { build } from "./bookFiles.js";
import { books } from "./randomBook.js";

it("임의의 책을 만들고 읽으면 같고 경고가 없다", async () => {
  await assert(
    property(books(), async (book) => {
      const { book: read, warnings } = await parseEpub(await build(book));
      expect(await comparable(read)).toEqual(await comparable(book));
      expect(warnings).toEqual([]);
    }),
    { numRuns: 300 },
  );
});

it("임의의 책 여섯 권에 epubcheck 오류가 없다", async () => {
  const chosen = await sample(books(), { numRuns: 6, seed: 29 });
  const codes = await Promise.all(
    chosen.map(async (book) => await checkFixture("random-book.epub", await build(book))),
  );
  // 목차의 순서를 일부러 섞은 책이다.
  expect(codes.flat().filter((code) => code !== "NAV-011")).toEqual([]);
});
