// biome-ignore-all lint/performance/noAwaitInLoops: 저장과 쪽마다 읽기는 앞의 답을 이어받는다

import { CHAPTER_SCHEMA_VERSION } from "@epub/chapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";

const NOW = Date.UTC(2027, 0, 2);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const paragraphs = (...texts: string[]) =>
  JSON.stringify({
    type: "doc",
    content: texts.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  });

async function setUp(chapters: number) {
  const { t, author } = await twoAuthors();
  const projectId = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const chapterIds: Id<"chapters">[] = [];
  for (let index = 0; index < chapters; index += 1) {
    chapterIds.push(
      await author.as.mutation(api.chapters.create, {
        ...{ projectId, title: `${index + 1}화` },
        doc: paragraphs(`${index + 1}화의 글`),
      }),
    );
  }
  /** `after` 뒤의 본문을 끝까지 받는다. */
  const readAll = async (after = 0) => {
    const pages = [await author.as.query(api.bookText.read, { projectId, after })];
    while (pages.at(-1)?.isDone === false) {
      pages.push(
        await author.as.query(api.bookText.read, { projectId, after: pages.at(-1)!.next }),
      );
    }
    return { pages, bodies: pages.flatMap(({ bodies }) => bodies), next: pages.at(-1)!.next };
  };
  return { t, author, projectId, chapterIds, readAll };
}

describe("책 전체의 본문 읽기", () => {
  it("챕터가 한 번에 읽는 수보다 많아도 현재 본문을 한 번씩 모두 준다", async () => {
    const { chapterIds, readAll } = await setUp(405);

    const { pages, bodies } = await readAll();

    expect(pages.length).toBe(3);
    expect(bodies.map(({ chapterId }) => chapterId)).toEqual(chapterIds);
    expect(bodies[404]).toEqual({
      ...{ chapterId: chapterIds[404], version: 1, docSchemaVersion: CHAPTER_SCHEMA_VERSION },
      doc: paragraphs("405화의 글"),
    });
  });

  it("본문이 크면 한도를 넘기 전에 나눠 준다", async () => {
    const { author, chapterIds, readAll } = await setUp(12);
    const large = paragraphs(...Array.from({ length: 300 }, () => "가".repeat(800)));
    for (const chapterId of chapterIds) {
      await author.as.mutation(api.chapters.save, { chapterId, doc: large, baseVersion: 1 });
    }

    const { pages, bodies } = await readAll();

    expect(pages.length).toBeGreaterThan(1);
    expect(new Set(bodies.map(({ chapterId }) => chapterId))).toEqual(new Set(chapterIds));
  });

  it("끝까지 읽은 뒤에는 그 사이 바뀐 챕터만 준다. 지운 챕터는 주지 않는다", async () => {
    const { author, chapterIds, readAll } = await setUp(3);
    const [first, second, third] = chapterIds as [Id<"chapters">, Id<"chapters">, Id<"chapters">];
    vi.setSystemTime(NOW + 60_000);
    const { next } = await readAll();
    expect((await readAll(next)).bodies).toEqual([]);

    await author.as.mutation(api.chapters.save, {
      ...{ chapterId: second, doc: paragraphs("고친 글"), baseVersion: 1 },
    });
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId: third, doc: paragraphs("고친 글"), baseVersion: 1 },
    });
    await author.as.mutation(api.chapters.remove, { chapterId: third });

    expect(
      (await readAll(next)).bodies.map(({ chapterId, version }) => [chapterId, version]),
    ).toEqual([[second, 2]]);
    expect((await readAll()).bodies.map(({ chapterId }) => chapterId)).toEqual([first, second]);
  });

  it("막 저장된 본문은 다음에도 준다. 먼저 시작한 저장이 늦게 보일 수 있다", async () => {
    const { author, chapterIds, readAll } = await setUp(1);
    vi.setSystemTime(NOW + 60_000);
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId: chapterIds[0]!, doc: paragraphs("고친 글"), baseVersion: 1 },
    });
    const { next } = await readAll();

    expect((await readAll(next)).bodies).toHaveLength(1);
    vi.setSystemTime(NOW + 120_000);
    expect((await readAll((await readAll(next)).next)).bodies).toEqual([]);
  });
});

describe("찾아 바꾼 글 저장", () => {
  it("바꾸기 전의 자동 저장은 8일이 지나도 남고, 바꾼 글은 보통 자동 저장이다", async () => {
    const { t, author, chapterIds } = await setUp(1);
    const chapterId = chapterIds[0]!;
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, doc: paragraphs("서윤은"), baseVersion: 1 },
    });

    expect(
      await author.as.mutation(api.bookText.replace, {
        ...{ chapterId, doc: paragraphs("서연은"), baseVersion: 2 },
      }),
    ).toEqual({ stale: false, version: 3 });
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, doc: paragraphs("서연은 걸었다"), baseVersion: 3 },
    });
    vi.setSystemTime(NOW + 8 * DAY);
    await t.mutation(internal.cleanup.autosaves.run, {});

    const { page } = await author.as.query(api.chapterOps.listVersions, {
      ...{ chapterId, paginationOpts: { numItems: 10, cursor: null } },
    });
    expect(page.map(({ version, source }) => [version, source])).toEqual([
      [4, "autosave"],
      [2, "pre-replace"],
      [1, "manual"],
    ]);
    const body = await author.as.query(api.chapterOps.getVersionBody, { versionId: page[1]!._id });
    expect(body.doc).toBe(paragraphs("서윤은"));
  });

  it("그 사이 바뀌었으면 아무것도 쓰지 않는다", async () => {
    const { author, chapterIds } = await setUp(1);
    const chapterId = chapterIds[0]!;
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, doc: paragraphs("다른 탭"), baseVersion: 1 },
    });

    expect(
      await author.as.mutation(api.bookText.replace, {
        ...{ chapterId, doc: paragraphs("바꾼 글"), baseVersion: 1 },
      }),
    ).toEqual({ stale: true, version: 2 });
    expect(await author.as.query(api.chapters.getBody, { chapterId })).toMatchObject({
      ...{ doc: paragraphs("다른 탭"), version: 2 },
    });
  });
});
