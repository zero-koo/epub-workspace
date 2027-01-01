import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { epubcheckCode, type LogEntry, record } from "../convex/log.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import type { FreeText } from "./freeText.js";
import { memoryBlob } from "./memoryBlob.js";

const NOW = Date.UTC(2026, 11, 27);
const HOUR = 60 * 60 * 1000;
const MONTH = 31 * 24 * HOUR;

const logs: Record<string, unknown>[] = [];
const of = (event: LogEntry["event"]) => logs.filter((entry) => entry.event === event);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  logs.length = 0;
  for (const level of ["error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      logs.push({ level, ...JSON.parse(line) });
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("받는 값", () => {
  it("아무 글이나 넣을 수 있는 자리가 없다", () => {
    expectTypeOf<FreeText<{ steps: { title: string }[] }>>().toEqualTypeOf<true>();
    expectTypeOf<FreeText<LogEntry>>().toEqualTypeOf<never>();
  });

  it("글자, 모르는 이름, 모르는 필드는 타입 검사가 막는다", () => {
    const title: string = "비밀 제목";
    const jobId = "id" as Id<"exports">;
    const [userId, projectId] = ["id" as Id<"users">, "id" as Id<"projects">];
    const attempts = [
      // @ts-expect-error 정하지 않은 이름
      () => record({ event: title, files: 1 }),
      // @ts-expect-error 정하지 않은 필드
      () => record({ event: "files.delete_retries", files: 1, title }),
      // @ts-expect-error 글자로 적은 수
      () => record({ event: "files.delete_retries", files: title }),
      // @ts-expect-error 확인하지 않은 코드
      () => record({ ...codes, byCode: [{ code: title, count: 1 }] }),
      // @ts-expect-error 아무 글자의 id
      () => record({ event: "epubcheck.requested", jobId: title, answer: "run" }),
      // @ts-expect-error 편집기 카운터에 적은 글자
      () => record({ event: "editor.restore_offered", userId, serverAhead: title }),
      // @ts-expect-error 저장 충돌에 붙인 본문
      () => record({ event: "chapter.save_stale", userId, projectId, doc: title }),
    ];
    const codes = { event: "epubcheck.errors_by_code", jobId, omitted: 0 } as const;
    expect(attempts).toHaveLength(7);
  });

  it("epubcheck 의 코드를 세고, 코드의 모양이 아닌 글자는 other 로 센다", () => {
    const byCode = ["RSC-005", "HTM_058", "비밀 원고", "RSC-005", "RSC-005\n비밀"].map((code) => ({
      ...{ code: epubcheckCode(code), count: 1 },
    }));
    const jobId = "id" as Id<"exports">;
    record({ event: "epubcheck.errors_by_code", jobId, byCode, omitted: 2 });
    expect(logs).toEqual([
      {
        ...{ level: "info", event: "epubcheck.errors_by_code", jobId, omitted: 2 },
        byCode: { "RSC-005": 2, HTM_058: 1, other: 2 },
      },
    ]);
  });
});

describe("저장 충돌", () => {
  it("오래된 저장마다 한 줄을 남기고 성공한 저장에는 남기지 않는다", async () => {
    const { t, author } = await twoAuthors();
    const book = await seedBook(t, author.id);
    const { projects: projectId, chapters: chapterId, chapterVersions: versionId } = book;
    const doc = '{"type":"doc","content":[{"type":"paragraph"}]}';
    const savers = [
      async (baseVersion: number) =>
        await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion }),
      async (baseVersion: number) =>
        await author.as.mutation(api.chapters.saveManual, {
          ...{ chapterId, doc, baseVersion, memo: "비밀 메모", keepsReplaced: true },
        }),
      async (baseVersion: number) =>
        await author.as.mutation(api.chapterOps.restore, { versionId, baseVersion }),
    ];

    for (const [index, save] of savers.entries()) {
      logs.length = 0;
      // biome-ignore lint/performance/noAwaitInLoops: 앞 저장의 버전을 이어받는다
      expect(await save(index + 1)).toMatchObject({ stale: false });
      expect(logs).toEqual([]);

      expect(await save(index + 1)).toMatchObject({ stale: true });
      expect(logs).toEqual([
        { level: "info", event: "chapter.save_stale", userId: author.id, projectId },
      ]);
    }
  });
});

describe("정리 작업", () => {
  async function setUp() {
    const blob = memoryBlob();
    const { t, author } = await twoAuthors({
      "../convex/blobStore.ts": async () => blob.module,
    });
    const book = await seedBook(t, author.id);
    const { projects: projectId } = book;
    const file = {
      ...({ ownerId: author.id, projectId, kind: "image", contentType: "image/png" } as const),
      ...{ pathname: "files/x.png", byteSize: 1, uploadExpiresAt: 0 },
    };
    return { t, author, ...book, projectId, file };
  }
  type World = Awaited<ReturnType<typeof setUp>>;

  const old = NOW - MONTH;
  // `purge` 는 아래에서, 작가를 받는 `clips` 는 `clips.test.ts` 에서 본다.
  /** 지울 것을 두 개씩 만든다. 하나만 만들면 돈 횟수를 세어도 통과한다. */
  const tasks: Record<
    Exclude<keyof typeof internal.cleanup, "clips" | "drift" | "purge">,
    (world: World) => Promise<void>
  > = {
    abandoned: async ({ t, file }) =>
      await t.run(async ({ db }) => {
        await db.insert("files", { ...file, state: { kind: "reserved" } });
        await db.insert("files", { ...file, state: { kind: "reserved" } });
      }),
    autosaves: async ({ t, projectId, chapters: chapterId }) =>
      await t.run(async ({ db }) => {
        const add = async (version: number) => {
          const bodyId = await db.insert("chapterBodies", { projectId, doc: "{}" });
          await db.insert("chapterVersions", {
            ...{ projectId, chapterId, version, bodyId, docSchemaVersion: 1, wordCount: 0 },
            ...{ savedAt: old, source: "autosave", supersededAt: old },
          });
        };
        await add(2);
        await add(3);
      }),
    chapters: async ({ t, projectId, chapters: chapterId }) =>
      await t.run(async ({ db }) => {
        const bodyId = await db.insert("chapterBodies", { projectId, doc: "{}" });
        await db.insert("chapterVersions", {
          ...{ projectId, chapterId, version: 2, bodyId, docSchemaVersion: 1, wordCount: 0 },
          ...{ savedAt: old, source: "manual" },
        });
        await db.insert("chapterPurges", { projectId, chapterId, dueAt: old });
      }),
    // `seedBook` 이 조각을 둘 만든다.
    exportParts: async () => {
      vi.setSystemTime(NOW + 2 * HOUR);
    },
    files: async ({ t, file }) =>
      await t.run(async ({ db }) => {
        const state = { kind: "deleting", nextAttemptAt: 0, attempts: 0 } as const;
        await db.insert("files", { ...file, state });
        await db.insert("files", { ...file, state });
      }),
    jobs: async ({ t, author, exports, imports }) =>
      await t.run(async ({ db }) => {
        await db.delete("exports", exports);
        await db.delete("imports", imports);
        const progress = { status: "failed", finishedAt: old, error: "internal-error" } as const;
        const row = { ownerId: author.id, requestKey: "x", progress };
        await db.insert("imports", { ...row, warnings: [], omittedWarnings: 0 });
        await db.insert("imports", { ...row, warnings: [], omittedWarnings: 0 });
      }),
    orphans: async ({ t, projectId, files: fileId }) =>
      await t.run(async ({ db }) => {
        const orphan = { projectId, kind: "image", contentType: "image/png" } as const;
        const fields = { ...orphan, fileId, uploadFileId: fileId, orphanedAt: old };
        await db.insert("assets", fields);
        await db.insert("assets", fields);
      }),
    trash: async ({ t, author, projectId }) => {
      const lifecycle = { state: "trashed", deletedAt: old } as const;
      await seedBook(t, author.id, lifecycle);
      await t.run(async ({ db }) => await db.patch("projects", projectId, { lifecycle }));
    },
    validation: async ({ t }) =>
      await t.run(async ({ db }) => {
        const result = { issues: [], omittedIssues: 0, ranAt: old };
        await db.insert("validationResults", { ...result, sha256: "1" });
        await db.insert("validationResults", { ...result, sha256: "2" });
      }),
  };

  it.each(Object.keys(tasks) as (keyof typeof tasks)[])(
    "%s 는 지운 수를 남기고, 지울 것이 없으면 적지 않는다",
    async (task) => {
      const world = await setUp();
      await tasks[task](world);
      const run = async () => {
        await world.t.mutation(internal.cleanup[task].run, {});
        await world.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
      };
      await run();
      const mine = () => of("cleanup.deletions").filter((entry) => entry.task === task);
      expect(mine()).toEqual([{ level: "info", event: "cleanup.deletions", task, count: 2 }]);

      logs.length = 0;
      await run();
      expect(mine()).toEqual([]);
    },
  );

  it("purge 는 책 하나에 딸려 지운 행을 모두 센다", async () => {
    const { t, projectId } = await setUp();
    await t.run(async ({ db }) => {
      await db.patch("projects", projectId, { lifecycle: { state: "purging" } });
    });
    for (let day = 0; day < 2; day += 1) {
      vi.advanceTimersByTime(2 * HOUR);
      // biome-ignore lint/performance/noAwaitInLoops: 파일이 지워져야 프로젝트 행이 지워진다
      await t.mutation(internal.cleanup.purge.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
    const rows = of("cleanup.deletions").filter(({ task }) => task === "purge");
    // 버전, 챕터, 에셋, 조각 둘, 내보내기, 가져오기, 개정, 프로젝트.
    expect(rows.reduce((sum, { count }) => sum + Number(count), 0)).toBe(9);
  });

  it("어긋남 점검이 종류별 저장량과 가장 큰 프로젝트를 남긴다", async () => {
    const { t, author, file, projectId } = await setUp();
    const { projects: small } = await seedBook(t, author.id);
    const add = async (fields: Partial<Doc<"files">>) =>
      await t.run(async ({ db }) => {
        await db.insert("files", { ...file, state: { kind: "stored", etag: "x" }, ...fields });
      });
    await add({ byteSize: 100 });
    await add({ projectId: small, byteSize: 40, kind: "font" });
    await add({ byteSize: 5000, state: { kind: "reserved" } });

    await t.action(internal.cleanup.drift.run, {});

    expect(of("files.stored")).toEqual([
      { level: "info", event: "files.stored", kind: "image", files: 3, bytes: 102 },
      { level: "info", event: "files.stored", kind: "font", files: 1, bytes: 40 },
    ]);
    expect(of("files.largest_project")).toEqual([
      { level: "info", event: "files.largest_project", projectId, bytes: 101 },
    ]);
  });
});
