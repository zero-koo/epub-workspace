import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id, TableNames } from "../convex/_generated/dataModel.js";
import schema from "../convex/schema.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";

const NOW = Date.UTC(2026, 11, 26);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIB = 1024 * 1024;

type Lifecycle = Doc<"projects">["lifecycle"];
interface Row {
  _id: string;
}

const purging: Lifecycle = { state: "purging" };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tableNames = Object.keys(schema.tables) as TableNames[];

/** `projects` 를 가리키거나, 그런 테이블을 가리키는 테이블. */
const bookTables = (() => {
  const found = new Set(["projects"]);
  let size: number;
  do {
    ({ size } = found);
    for (const [name, table] of Object.entries(schema.tables)) {
      const fields = JSON.stringify(table.validator);
      if ([...found].some((target) => fields.includes(`"tableName":"${target}"`))) {
        found.add(name);
      }
    }
  } while (found.size > size);
  return [...found];
})();

async function setUp() {
  const blob = memoryBlob();
  const { t, author, stranger } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });

  const allRows = async () =>
    await t.run(
      async ({ db }) =>
        Object.fromEntries(
          await Promise.all(
            tableNames.map(async (table) => [table, await db.query(table).take(10_000)] as const),
          ),
        ) as unknown as Record<TableNames, Row[]>,
    );

  /** 파일이 Blob 에 있는 `images` 장의 이미지와 그것을 보이는 참조. */
  const addImages = async (ownerId: Id<"users">, projectId: Id<"projects">, count: number) =>
    await t.run(
      async ({ db }) =>
        await Promise.all(
          Array.from({ length: count }, async () => {
            const file = { projectId, kind: "image", contentType: "image/png" } as const;
            const fileId = await db.insert("files", {
              ...{ ...file, ownerId, byteSize: 10, uploadExpiresAt: 0, pathname: "" },
              state: { kind: "stored", etag: "x" },
            });
            const pathname = `files/${fileId}.png`;
            await db.patch("files", fileId, { pathname });
            blob.files.set(pathname, { bytes: new Uint8Array(10), etag: "x" });
            const assetId = await db.insert("assets", { ...file, fileId, uploadFileId: fileId });
            await db.insert("assetRefs", { projectId, assetId, holderId: projectId });
            return { fileId, assetId, pathname };
          }),
        ),
    );

  /** 등록하지 않아 에셋이 없는 파일. */
  const addLooseFiles = async (ownerId: Id<"users">, projectId: Id<"projects">, count: number) =>
    await t.run(
      async ({ db }) =>
        await Promise.all(
          Array.from({ length: count }, async (_, index) => {
            const pathname = `files/loose${index}.png`;
            blob.files.set(pathname, { bytes: new Uint8Array(1), etag: "x" });
            return await db.insert("files", {
              ...{ ownerId, projectId, pathname, kind: "image", contentType: "image/png" },
              ...{ byteSize: 1, uploadExpiresAt: 0, state: { kind: "reserved" } },
            });
          }),
        ),
    );

  /** 책에 딸릴 수 있는 테이블마다 행이 있는 책. 챕터 하나는 작가가 지워 정리를 기다린다. */
  const addBook = async (who = author, lifecycle: Lifecycle = { state: "active" }) => {
    const book = await seedBook(t, who.id, lifecycle);
    const { projects: projectId, files, chapters } = book;
    const pathname = `files/${files}.png`;
    blob.files.set(pathname, { bytes: new Uint8Array(1), etag: "seed" });
    const images = await addImages(who.id, projectId, 3);
    const removed = await t.run(async ({ db }) => {
      await db.patch("files", files, { pathname });
      const usage = await db
        .query("ownerUsage")
        .withIndex("by_owner", (q) => q.eq("ownerId", who.id))
        .unique();
      const fileBytes = 31 + (usage?.fileBytes ?? 0);
      await (usage === null
        ? db.insert("ownerUsage", { ownerId: who.id, fileBytes })
        : db.patch("ownerUsage", usage._id, { fileBytes }));
      await db.insert("tocs", { projectId, entries: [{ depth: 0, chapterId: chapters }] });
      await db.insert("validationRuns", { projectId, date: "2026-12-26", count: 1 });

      const chapterId = await db.insert("chapters", {
        ...{ projectId, position: 2048, title: "지울 화", isDraft: false },
      });
      await Promise.all(
        Array.from({ length: 12 }, async (_, index) => {
          const bodyId = await db.insert("chapterBodies", { projectId, doc: "{}" });
          const holderId = await db.insert("chapterVersions", {
            ...{ projectId, chapterId, bodyId, version: index + 1, source: "manual" },
            ...{ docSchemaVersion: 1, wordCount: 0, savedAt: 0 },
          });
          await db.insert("assetRefs", { projectId, holderId, assetId: images[0]!.assetId });
        }),
      );
      await db.delete("chapters", chapterId);
      await db.insert("chapterPurges", { projectId, chapterId, dueAt: NOW });
      return chapterId;
    });
    const ids: string[] = [...Object.values(book), removed];
    return { ...book, projectId, images, ids };
  };
  type Book = Awaited<ReturnType<typeof addBook>>;

  /** `book` 의 문서를 가리키거나 그 책에 딸린 행의 테이블마다의 수. 감사 로그는 뺀다. */
  const tracesOf = async ({ ids }: Book) =>
    Object.fromEntries(
      Object.entries(await allRows())
        .filter(([table]) => table !== "auditLog")
        .map(([table, rows]) => [
          table,
          rows.filter((row) => ids.some((id) => JSON.stringify(row).includes(id))).length,
        ])
        .filter(([, count]) => count !== 0),
    );

  const usage = async (ownerId = author.id) =>
    await t.run(
      async ({ db }) =>
        (
          await db
            .query("ownerUsage")
            .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
            .unique()
        )?.fileBytes,
    );
  const project = async (projectId: Id<"projects">) =>
    await t.run(async ({ db }) => await db.get("projects", projectId));

  /** 이미 시각이 된 함수를 끝까지 돌린다. */
  const settle = async () => {
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
  };
  /** 예약된 함수를 모두 없앤다. 백업을 복원한 것과 같다. */
  const loseScheduled = async () => {
    await t.run(async ({ db, scheduler }) => {
      const jobs = await db.system.query("_scheduled_functions").take(1000);
      await Promise.all(
        jobs
          .filter(({ state }) => state.kind === "pending")
          .map(async ({ _id }) => await scheduler.cancel(_id)),
      );
    });
  };

  const step = async (projectId: Id<"projects">) => {
    await t.mutation(internal.cleanup.purge.purgeProject, { projectId });
    await loseScheduled();
  };
  /** 하루에 한 번 도는 두 작업과 한 시간에 한 번 도는 파일 지우기를 부르고 바로 예약된 일까지 끝낸다. */
  const daily = async () => {
    await t.mutation(internal.cleanup.trash.run, {});
    await settle();
    await t.mutation(internal.cleanup.files.run, {});
    await settle();
    await t.mutation(internal.cleanup.purge.run, {});
    await settle();
  };

  return {
    ...{
      t,
      author,
      stranger,
      blob,
      allRows,
      addImages,
      addLooseFiles,
      addBook,
      tracesOf,
      usage,
      project,
    },
    ...{ settle, loseScheduled, step, daily },
  };
}

describe("30일 만료", () => {
  it("30일이 지난 휴지통 프로젝트만 purging 이 되고 감사 로그에 남는다", async () => {
    const { t, author, addBook, project, loseScheduled } = await setUp();
    const expired = await addBook(author, { state: "trashed", deletedAt: NOW - 30 * DAY });
    const recent = await addBook(author, { state: "trashed", deletedAt: NOW - 30 * DAY + MINUTE });
    const active = await addBook();
    const importing = await addBook(author, { state: "importing" });

    await t.mutation(internal.cleanup.trash.run, {});
    await loseScheduled();

    const states = await Promise.all(
      [expired, recent, active, importing].map(
        async ({ projectId }) => (await project(projectId))?.lifecycle.state,
      ),
    );
    expect(states).toEqual(["purging", "trashed", "active", "importing"]);
    const log = await t.run(async ({ db }) => await db.query("auditLog").take(10));
    expect(log).toMatchObject([
      {
        ...{ actor: "system", action: "hard-delete", notes: "retention-expired" },
        ...{ targetId: expired.projectId, targetUserId: author.id },
      },
    ]);
    await expect(
      author.as.mutation(api.trash.restore, { projectId: expired.projectId }),
    ).rejects.toMatchObject({ data: { code: "not-found" } });
  });

  it("한 묶음보다 많아도 모두 지운다", async () => {
    const { t, author, allRows, daily } = await setUp();
    await t.run(async ({ db }) => {
      await Promise.all(
        Array.from({ length: 23 }, () =>
          db.insert("projects", {
            ...{ ownerId: author.id, title: "책", language: "ko" },
            metadata: { subjects: [], contributors: [] },
            lifecycle: { state: "trashed", deletedAt: 0 },
          }),
        ),
      );
    });

    await daily();

    const { projects, auditLog } = await allRows();
    expect(projects).toEqual([]);
    expect(auditLog).toHaveLength(23);
  });
});

describe("영구 삭제", () => {
  it("책을 가리키는 행과 파일이 모두 없어지고 다른 책은 그대로다", async () => {
    const { t, author, stranger, blob, addBook, tracesOf, usage, allRows, daily } = await setUp();
    const book = await addBook(author, { state: "trashed", deletedAt: NOW });
    const others = [
      await addBook(),
      await addBook(author, { state: "trashed", deletedAt: NOW }),
      await addBook(author, { state: "importing" }),
      await addBook(stranger),
    ];
    // 스키마에 책을 가리키는 테이블이 늘면 `addBook` 에도 넣어야 지나간다.
    expect(new Set(Object.keys(await tracesOf(book)))).toEqual(new Set(bookTables));
    const belongsToBook = (row: Row) => book.ids.some((id) => JSON.stringify(row).includes(id));
    const { auditLog: _, ownerUsage: __, ...before } = await allRows();

    await author.as.mutation(api.trash.purgeNow, { projectId: book.projectId });
    await daily();

    expect(await tracesOf(book)).toEqual({});
    const { auditLog, ownerUsage: ___, ...after } = await allRows();
    expect(after).toEqual(
      Object.fromEntries(
        Object.entries(before).map(([table, rows]) => [
          table,
          rows.filter((row) => !belongsToBook(row)),
        ]),
      ),
    );
    expect(auditLog).toMatchObject([{ action: "hard-delete", targetId: book.projectId }]);
    const kept = others.flatMap(({ files, images }) => [
      `files/${files}.png`,
      ...images.map(({ pathname }) => pathname),
    ]);
    expect(new Set(blob.files.keys())).toEqual(new Set(kept));
    expect([await usage(author.id), await usage(stranger.id)]).toEqual([3 * 31, 31]);
    expect(await t.run(async ({ db }) => (await db.query("users").take(10)).length)).toBe(2);
  });

  it.each<Lifecycle>([
    { state: "active" },
    { state: "importing" },
    { state: "trashed", deletedAt: 0 },
  ])("$state 프로젝트를 넘겨도 아무것도 지우지 않는다", async (lifecycle) => {
    const { t, author, addBook, allRows, settle } = await setUp();
    const { projectId } = await addBook(author, lifecycle);
    const before = await allRows();

    await t.mutation(internal.cleanup.purge.purgeProject, { projectId });
    await t.mutation(internal.cleanup.purge.run, {});
    await settle();

    expect(await allRows()).toEqual(before);
  });

  it("Blob 이 실패하는 동안 프로젝트 행이 남고, 되살아나면 끝까지 지운다", async () => {
    const { blob, author, addBook, tracesOf, daily } = await setUp();
    const book = await addBook(author, purging);
    blob.outage.isDown = true;

    await daily();
    vi.setSystemTime(NOW + DAY);
    await daily();

    expect(await tracesOf(book)).toEqual({ projects: 1, files: 4 });
    expect(blob.files.size).toBe(4);

    blob.outage.isDown = false;
    vi.setSystemTime(NOW + 3 * DAY);
    await daily();

    expect(await tracesOf(book)).toEqual({});
    expect(blob.files.size).toBe(0);
  });

  it("에셋이 없는 파일이 한 쪽보다 많아도 모두 지운다", async () => {
    const { author, blob, allRows, addBook, addLooseFiles, tracesOf, daily } = await setUp();
    const book = await addBook(author, purging);
    await addLooseFiles(author.id, book.projectId, 450);
    blob.outage.isDown = true;
    await daily();
    expect(await tracesOf(book)).toEqual({ projects: 1, files: 454 });
    const files = (await allRows()).files as Doc<"files">[];
    expect(files.filter(({ state }) => state.kind !== "deleting")).toEqual([]);

    blob.outage.isDown = false;
    vi.setSystemTime(NOW + 3 * DAY);
    await daily();

    expect(await tracesOf(book)).toEqual({});
    expect(blob.files.size).toBe(0);
  });

  it("뒤쪽 파일이 먼저 없어져도 앞쪽 파일이 남아 있으면 프로젝트 행을 남긴다", async () => {
    const { t, author, blob, addBook, addLooseFiles, step, tracesOf, settle } = await setUp();
    const book = await addBook(author, purging);
    const loose = await addLooseFiles(author.id, book.projectId, 200);
    blob.outage.isDown = true;
    for (let steps = 0; steps < 12; steps += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 딸린 행이 모두 없어질 때까지 한 묶음씩 지운다
      await step(book.projectId);
    }
    // 첫 쪽(200개)을 지나 다음 쪽이 예약된 뒤에, 그 쪽에 있던 파일이 없어진다.
    await t.mutation(internal.cleanup.purge.purgeProject, { projectId: book.projectId });
    await t.run(async ({ db }) => {
      await Promise.all(loose.slice(-4).map((fileId) => db.delete("files", fileId)));
    });
    await settle();

    expect(await tracesOf(book)).toEqual({ projects: 1, files: 200 });
  });

  it("예약이 사라진 영구 삭제가 여럿이어도 모두 이어서 끝낸다", async () => {
    const { author, addBook, tracesOf, daily } = await setUp();
    const books: Awaited<ReturnType<typeof addBook>>[] = [];
    for (let count = 0; count < 12; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 사용량을 서로 덮어쓰지 않게 차례로 만든다
      books.push(await addBook(author, purging));
    }

    await daily();

    expect(await Promise.all(books.map(tracesOf))).toEqual(books.map(() => ({})));
  });

  it("지금 영구 삭제를 누르면 예약 작업을 기다리지 않고 딸린 행과 파일을 지운다", async () => {
    const { author, blob, addBook, tracesOf, settle } = await setUp();
    const book = await addBook(author, { state: "trashed", deletedAt: NOW });

    await author.as.mutation(api.trash.purgeNow, { projectId: book.projectId });
    await settle();

    const { projects: _, ...rest } = await tracesOf(book);
    expect(rest).toEqual({});
    expect(blob.files.size).toBe(0);
  });

  it("지워지지 않는 파일이 하나 있어도 다른 책의 영구 삭제는 끝난다", async () => {
    const { blob, author, addBook, tracesOf, daily } = await setUp();
    const stuck = await addBook(author, purging);
    const next = await addBook(author, purging);
    blob.undeletable.add(stuck.images[0]!.pathname);

    await daily();

    expect(await tracesOf(stuck)).toEqual({ projects: 1, files: 1 });
    expect(await tracesOf(next)).toEqual({});
  });

  it("어느 묶음에서 멈추든 다음 예약 작업이 이어서 끝낸다", async () => {
    const { addBook, author, step, tracesOf, daily } = await setUp();
    for (let steps = 0; steps <= 12; steps += 1) {
      // biome-ignore-start lint/performance/noAwaitInLoops: 멈춘 자리마다 차례로 확인한다
      const book = await addBook(author, purging);
      for (let done = 0; done < steps; done += 1) {
        await step(book.projectId);
      }
      expect(await tracesOf(book)).toMatchObject({ projects: 1 });
      await daily();
      expect(await tracesOf(book)).toEqual({});
      // biome-ignore-end lint/performance/noAwaitInLoops: 멈춘 자리마다 차례로 확인한다
    }
  });

  it("두 번 겹쳐 돌아도 끝나고 사용량을 한 번만 돌려준다", async () => {
    const { t, author, addBook, tracesOf, usage, daily } = await setUp();
    await addBook();
    const book = await addBook(author, purging);

    await t.mutation(internal.cleanup.purge.run, {});
    await t.mutation(internal.cleanup.purge.run, {});
    await daily();

    expect(await tracesOf(book)).toEqual({});
    expect(await usage()).toBe(31);
  });

  it("도는 동안 늦게 적힌 행도 남기지 않는다", async () => {
    const { t, author, addBook, step, tracesOf, daily } = await setUp();
    const book = await addBook(author, purging);
    for (let steps = 0; steps < 12; steps += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 딸린 행이 모두 없어질 때까지 한 묶음씩 지운다
      await step(book.projectId);
    }
    expect(await tracesOf(book)).toEqual({ projects: 1, files: 4 });

    await t.mutation(internal.validation.claimRun, { projectId: book.projectId });
    await daily();

    expect(await tracesOf(book)).toEqual({});
  });

  it("주소가 살아 있는 업로드는 만료되고 1시간 뒤에 파일까지 지운다", async () => {
    const { t, author, blob, addBook, tracesOf, daily, settle } = await setUp();
    const { projectId, ...book } = await addBook();
    const [reserved] = await author.as.action(api.assets.requestUploads, {
      projectId,
      uploads: [{ kind: "image", contentType: "image/png", byteSize: 5 }],
    });
    await author.as.mutation(api.trash.move, { projectId });
    await author.as.mutation(api.trash.purgeNow, { projectId });
    await settle();
    blob.upload(reserved!.uploadUrl, new Uint8Array(5));
    await daily();
    expect(blob.files.size).toBe(1);
    expect(await tracesOf({ projectId, ...book })).toEqual({ projects: 1, files: 1 });

    vi.setSystemTime(NOW + DAY);
    await t.mutation(internal.cleanup.abandoned.run, {});
    await daily();

    expect(blob.files.size).toBe(0);
    expect(await tracesOf({ projectId, ...book })).toEqual({});
  });
});

describe("다른 정리와 겹칠 때", () => {
  const cleanups = [
    { name: "챕터 정리", run: internal.cleanup.chapters.run },
    { name: "고아 이미지 정리", run: internal.cleanup.orphans.run },
  ];

  it.each(
    cleanups.flatMap(({ name, run }) =>
      [true, false].map((purgeFirst) => ({ name, run, purgeFirst })),
    ),
  )("$name 과 번갈아 돌아도 둘 다 끝난다 (영구 삭제 먼저: $purgeFirst)", async (order) => {
    const { t, author, blob, addBook, step, tracesOf, usage, loseScheduled, daily } = await setUp();
    const kept = await addBook();
    const keptTraces = await tracesOf(kept);
    const book = await addBook(author, purging);
    // 이미지 하나는 이미 30일 지난 고아라 두 작업이 같은 에셋과 파일을 지운다.
    await t.run(async ({ db }) => {
      const { assetId } = book.images[1]!;
      const refs = await db
        .query("assetRefs")
        .withIndex("by_asset", (q) => q.eq("assetId", assetId))
        .take(10);
      await Promise.all(refs.map(({ _id }) => db.delete("assetRefs", _id)));
      await db.patch("assets", assetId, { orphanedAt: NOW - 30 * DAY });
    });
    // `kept` 의 지운 챕터는 아직 때가 아니다. 챕터 정리가 `book` 의 챕터를 먼저 잡게 한다.
    await t.run(async ({ db }) => {
      const purge = await db
        .query("chapterPurges")
        .withIndex("by_project", (q) => q.eq("projectId", kept.projectId))
        .unique();
      await db.patch("chapterPurges", purge!._id, { dueAt: NOW + DAY });
    });
    vi.setSystemTime(NOW + 1);
    const purge = async () => await step(book.projectId);
    const clean = async () => {
      await t.mutation(order.run, {});
      await loseScheduled();
    };

    for (let round = 0; round < 15; round += 1) {
      // biome-ignore-start lint/performance/noAwaitInLoops: 두 작업을 정해진 순서로 한 묶음씩 번갈아 돌린다
      await (order.purgeFirst ? purge() : clean());
      await (order.purgeFirst ? clean() : purge());
      // biome-ignore-end lint/performance/noAwaitInLoops: 두 작업을 정해진 순서로 한 묶음씩 번갈아 돌린다
    }
    await daily();

    expect(await tracesOf(book)).toEqual({});
    expect(await tracesOf(kept)).toEqual(keptTraces);
    expect(blob.files.size).toBe(4);
    expect(await usage()).toBe(31);
  });
});

describe("한 트랜잭션의 한도", () => {
  // Convex 의 트랜잭션 한도(docs/adr/0018).
  const limits = {
    ...{ bytesRead: 16 * MIB, bytesWritten: 16 * MIB, databaseQueries: 4096 },
    ...{ documentsRead: 32_000, documentsWritten: 16_000, functionsScheduled: 1000 },
  };

  it("큰 문서와 많은 행이 가득한 책도 묶음마다 한도 안에서 지운다", async () => {
    const { t, author, addBook, addImages, project, tracesOf, daily } = await setUp();
    const book = await addBook(author, purging);
    const { projectId } = book;
    await addImages(author.id, projectId, 1100);
    const megabyte = "x".repeat(1_000_000);
    for (let count = 0; count < 24; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 한 번에 넣으면 넣는 쪽이 커진다
      await t.run(async ({ db }) => {
        const pick = <Name extends "exports" | "imports">(row: Doc<Name>) => {
          const { _id, _creationTime, ...fields } = row;
          return fields;
        };
        const bodyId = await db.insert("chapterBodies", { projectId, doc: megabyte });
        await db.insert("chapterVersions", {
          ...{ projectId, chapterId: book.chapters, bodyId, version: count + 2, source: "manual" },
          ...{ docSchemaVersion: 1, wordCount: 0, savedAt: 0, memo: "𠮷".repeat(500) },
        });
        await db.insert("chapters", {
          ...{ projectId, position: 5000 + count, title: megabyte, isDraft: false },
        });
        const exported = pick<"exports">((await db.get("exports", book.exports))!);
        await db.insert("exports", {
          ...exported,
          progress: { status: "failed", finishedAt: 0, error: megabyte },
        });
        await db.insert("exportParts", {
          ...{ projectId, exportId: book.exports },
          part: { kind: "toc", entries: [{ depth: 0, title: megabyte }] },
        });
        const imported = pick<"imports">((await db.get("imports", book.imports))!);
        await db.insert("imports", {
          ...imported,
          warnings: [{ code: "x", message: megabyte }],
        });
      });
    }

    for (let runs = 0; runs < 50; runs += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 묶음마다 앞 묶음이 남긴 것을 이어서 지운다
      await t.run(
        async (ctx) =>
          await ctx.runMutation(
            internal.cleanup.purge.purgeProject,
            { projectId },
            { transactionLimits: limits },
          ),
      );
    }
    expect(await tracesOf(book)).toEqual({ projects: 1, files: 1104 });
    await daily();

    expect(await project(projectId)).toBeNull();
  }, 30_000);

  it("큰 프로젝트가 한꺼번에 만료돼도 한도 안에서 purging 으로 바꾼다", async () => {
    const { t, author } = await setUp();
    await t.run(async ({ db }) => {
      await Promise.all(
        Array.from({ length: 16 }, () =>
          db.insert("projects", {
            ...{ ownerId: author.id, title: "x".repeat(1_000_000), language: "ko" },
            metadata: { subjects: [], contributors: [] },
            lifecycle: { state: "trashed", deletedAt: 0 },
          }),
        ),
      );
    });

    await t.run(
      async (ctx) =>
        await ctx.runMutation(internal.cleanup.trash.run, {}, { transactionLimits: limits }),
    );

    const purgingNow = await t.run(
      async ({ db }) =>
        await db
          .query("projects")
          .withIndex("by_state_and_deleted_at", (q) => q.eq("lifecycle.state", "purging"))
          .take(100),
    );
    expect(purgingNow.length).toBeGreaterThan(0);
  });
});
