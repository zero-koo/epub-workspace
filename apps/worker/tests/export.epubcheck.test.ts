/** 실제 epubcheck 로 확인하는 내보내기. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type BookTocEntry, parseEpub } from "@epub/epub";
import { comparable, inExportOrder } from "@epub/fixtures/src/comparable.js";
import { READABLE, sanitized } from "@epub/fixtures/tests/bookFiles.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveBook } from "./saveBook.js";
import { passed, say, setUp, validateLocally } from "./world.js";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const outline = (toc: readonly BookTocEntry[] = []): string =>
  toc
    .map(
      ({ title, chapter, children }) =>
        `${title}@${chapter ?? "-"}${children.length > 0 ? `(${outline(children)})` : ""}`,
    )
    .join(" ");

describe("가져온 책", () => {
  it.each([
    ["짧은 책", "minimal-3.epub"],
    ["이미지와 표지", "with-images.epub"],
    ["루비", "with-ruby.epub"],
    ["각주", "heavy-footnotes.epub"],
    ["폰트", "obfuscated-fonts.epub"],
    ["중첩 목차", "multi-chapter-korean.epub"],
    ["EPUB 2 의 표지와 목차", "legacy-2.epub"],
    ["정화한 SVG", "edge/malicious-svg.epub"],
  ])("%s: 내보내면 epubcheck 문제가 없고, 다시 가져오면 뜻이 같다", async (_, name) => {
    const [, read] = READABLE.find(([fixture]) => fixture === name)!;
    const book = await sanitized((await parseEpub(await read())).book);
    const world = await setUp({ validate: validateLocally });
    await saveBook(world, book);

    const { exportId, progress } = await world.runExport();
    expect(progress).toMatchObject({ status: "done", hasFile: true, validation: passed });
    const again = await parseEpub(await world.download(exportId));
    expect(again.warnings).toEqual([]);
    expect(await comparable(await sanitized(again.book))).toEqual(
      await comparable(inExportOrder(book)),
    );
  });
});

describe("옵션", () => {
  it.each([
    [false, ["1화", "2화"], "프롤로그@-(1화@0) 2화@1"],
    [true, ["프롤로그", "1화", "외전", "2화"], "프롤로그@0(1화@1) 외전@2 2화@3"],
  ])("초안 넣기가 %s 면 챕터와 목차가 맞는다", async (includeDrafts, titles, toc) => {
    const world = await setUp({ validate: validateLocally });
    const chapterIds: Id<"chapters">[] = [];
    for (const title of ["프롤로그", "1화", "외전", "2화"]) {
      // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 챕터의 순서다
      chapterIds.push(await world.addChapter(title, say(`${title}의 본문`)));
    }
    const [prologue, first, extra, second] = chapterIds;
    for (const chapterId of [prologue!, extra!]) {
      // biome-ignore lint/performance/noAwaitInLoops: 같은 프로젝트의 버전을 함께 고친다
      await world.setDraft(chapterId);
    }
    await world.setToc([
      { depth: 0, chapterId: prologue! },
      { depth: 1, chapterId: first! },
      { depth: 0, chapterId: extra! },
      { depth: 0, chapterId: second! },
    ]);

    const { exportId, progress } = await world.runExport({ includeDrafts, validate: true });
    expect(progress).toMatchObject({ status: "done", validation: passed });
    const { book } = await parseEpub(await world.download(exportId));
    expect(book.chapters.map(({ title }) => title)).toEqual(titles);
    expect(outline(book.toc)).toBe(toc);
  });

  it("부로 묶은 책의 목차는 두 단계이고, 초안만 든 부와 빈 부는 빠진다", async () => {
    const world = await setUp({ validate: validateLocally });
    const chapterIds: Id<"chapters">[] = [];
    for (const title of ["프롤로그", "1화", "2화", "3화"]) {
      // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 챕터의 순서다
      chapterIds.push(await world.addChapter(title, say(`${title}의 본문`)));
    }
    const [prologue, first, second, third] = chapterIds;
    await world.setDraft(third!);
    await world.setToc([
      { depth: 0, chapterId: prologue! },
      { depth: 0, partId: "1", title: "1부 돌아온 계절" },
      { depth: 1, chapterId: first! },
      { depth: 1, chapterId: second! },
      { depth: 0, partId: "2", title: "2부 비의 도시" },
      { depth: 1, chapterId: third! },
      { depth: 0, partId: "3", title: "외전" },
    ]);

    const { exportId, progress } = await world.runExport({ includeDrafts: false, validate: true });
    expect(progress).toMatchObject({ status: "done", validation: passed });
    const { book } = await parseEpub(await world.download(exportId));
    expect(outline(book.toc)).toBe("프롤로그@0 1부 돌아온 계절@-(1화@1 2화@2)");
  });
});
