// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 1,000 챕터 책을 `.epub` 으로 만드는 시간(docs/REQUIREMENTS.md §8). `buildEpub` 만 잰다. Convex 에서 본문을 읽고 Blob 에
 * 올리는 시간과 epubcheck 의 시간은 빠진다.
 */

import { join } from "node:path";
import { buffer } from "node:stream/consumers";
// biome-ignore lint/performance/noNamespaceImport: base 의 모듈과 같은 자리에 넘긴다
import * as epub from "@epub/epub";
import { expect, it } from "vitest";
import { baseCheckout, enforce } from "../src/performanceGate.js";
import { syntheticBook } from "../tests/bookFiles.js";

const ROUNDS = 30;
const OPTIONS = { identifier: epub.bookIdentifier("performance"), modifiedAt: 0 };

type Epub = Pick<typeof import("@epub/epub"), "buildEpub" | "parseEpub">;

/**
 * 책을 한 번 만드는 시간을 재는 `time` 과, 읽은 책과 만든 책의 챕터 수. `Book` 의 모양이 PR 마다 다를 수 있어 책도 `epub` 의
 * 코드로 읽는다.
 */
async function prepare({ buildEpub, parseEpub }: Epub, source: Uint8Array) {
  const { book } = await parseEpub(source);
  const build = async () => await buffer(buildEpub(book, OPTIONS));
  // 첫 번은 코드를 읽고 최적화하는 시간이 섞인다.
  const built = await parseEpub(await build());
  const time = async () => {
    const start = performance.now();
    await build();
    return performance.now() - start;
  };
  return { time, chapters: [book, built.book].map(({ chapters }) => chapters.length) };
}

it("1,000 챕터 책을 30초 안에 만든다", async () => {
  const source = await syntheticBook("long-series.epub");
  const folder = baseCheckout();
  const head = await prepare(epub, source);
  expect(head.chapters[0]).toBeGreaterThanOrEqual(1000);
  expect(head.chapters[1]).toBe(head.chapters[0]);
  const base =
    folder === null
      ? null
      : await prepare((await import(join(folder, "packages/epub/src/index.ts"))) as Epub, source);

  const samples = { head: [] as number[], base: base === null ? null : ([] as number[]) };
  for (let round = 0; round < ROUNDS; round++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 서로 느리게 하지 않게 하나씩 번갈아 잰다
    samples.head.push(await head.time());
    if (base !== null) {
      samples.base?.push(await base.time());
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  await enforce({ name: "1,000 챕터 내보내기(buildEpub)", budgetMs: 30_000 }, samples);
});
