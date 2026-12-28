// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 1,000 챕터 책을 `.epub` 으로 만드는 시간(docs/REQUIREMENTS.md §8). `buildEpub` 만 잰다. Convex 에서 본문을 읽고 Blob 에
 * 올리는 시간과 epubcheck 의 시간은 빠진다.
 */

import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { type Book, bookIdentifier, buildEpub, parseEpub } from "@epub/epub";
import { expect, it } from "vitest";
import { baseCheckout, enforce } from "../src/performanceGate.js";
import { syntheticBook } from "../tests/bookFiles.js";

const ROUNDS = 30;
const OPTIONS = { identifier: bookIdentifier("performance"), modifiedAt: 0 };

type Build = typeof buildEpub;

async function time(build: Build, book: Book) {
  const start = performance.now();
  const epub = await buffer(build(book, OPTIONS));
  return { ms: performance.now() - start, epub };
}

it("1,000 챕터 책을 30초 안에 만든다", async () => {
  const { book } = await parseEpub(await syntheticBook("long-series.epub"));
  expect(book.chapters.length).toBeGreaterThanOrEqual(1000);

  const folder = baseCheckout();
  const base: Build | null =
    folder === null ? null : (await import(join(folder, "packages/epub/src/index.ts"))).buildEpub;
  // 첫 번은 코드를 읽고 최적화하는 시간이 섞인다. 만든 파일이 온전한지도 여기서 본다.
  const { epub } = await time(buildEpub, book);
  expect((await parseEpub(epub)).book.chapters).toHaveLength(book.chapters.length);
  if (base !== null) {
    await time(base, book);
  }

  const samples = { head: [] as number[], base: base === null ? null : ([] as number[]) };
  for (let round = 0; round < ROUNDS; round++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 서로 느리게 하지 않게 하나씩 번갈아 잰다
    samples.head.push((await time(buildEpub, book)).ms);
    if (base !== null) {
      samples.base?.push((await time(base, book)).ms);
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  await enforce({ name: "1,000 챕터 내보내기(buildEpub)", budgetMs: 30_000 }, samples);
});
