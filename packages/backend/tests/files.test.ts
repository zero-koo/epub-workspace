import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import {
  deleteFiles,
  FILE_QUOTA_BYTES,
  type FileUpload,
  registerFiles,
  reserveFiles,
} from "../convex/files.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 0, 1);

const nothing = { rows: 0, files: 0, bytes: 0 };

const png = (byteSize: number): FileUpload => ({
  kind: "image",
  contentType: "image/png",
  byteSize,
});

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const muted = (level: "info" | "error") => vi.spyOn(console, level).mockImplementation(() => {});

async function setUp() {
  const logs = { info: muted("info").mock, error: muted("error").mock };
  const blob = memoryBlob();
  const { t, author, stranger } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });

  const reserve = async (uploads: FileUpload[], uploadExpiresAt = Date.now() + 10 * MINUTE) =>
    await t.run(
      async (ctx) => await reserveFiles(ctx, { ownerId: author.id, uploadExpiresAt }, uploads),
    );
  const reserveOne = async (byteSize = 10) => (await reserve([png(byteSize)]))[0]!;

  /** 주소를 받아 올린다. */
  const upload = async ({ put }: Awaited<ReturnType<typeof reserveOne>>, byteSize = 10) => {
    const [url] = await t.action(internal.blobStore.signPuts, { puts: [put] });
    blob.upload(url!, new Uint8Array(byteSize));
  };

  /** 등록 action 의 뒷부분. Blob 에 물은 답을 그대로 mutation 에 넘긴다. */
  const register = async ({ fileId, put }: Awaited<ReturnType<typeof reserveOne>>) => {
    const [head] = await t.action(internal.blobStore.heads, { pathnames: [put.pathname] });
    await t.run(async (ctx) => await registerFiles(ctx, [{ fileId, head: head! }]));
  };

  const storeOne = async (byteSize = 10) => {
    const file = await reserveOne(byteSize);
    await upload(file, byteSize);
    await register(file);
    return file;
  };

  const remove = async (fileIds: Id<"files">[], options?: { notBefore: number }) =>
    await t.run(async (ctx) => await deleteFiles(ctx, fileIds, options));

  const row = async (fileId: Id<"files">) =>
    await t.run(async (ctx) => await ctx.db.get("files", fileId));
  const allRows = async () => await t.run(async (ctx) => await ctx.db.query("files").take(1000));
  const usage = async (ownerId = author.id) =>
    await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query("ownerUsage")
            .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
            .unique()
        )?.fileBytes ?? 0,
    );

  const leftovers = async () => ({
    rows: (await allRows()).length,
    files: blob.files.size,
    bytes: await usage(),
  });

  /** 예약된 함수를 부르지 않고 시각만 옮긴다. */
  const jumpTo = (time: number) => vi.setSystemTime(time);

  /** 예약된 함수를 모두 없앤다. 백업을 복원했거나 action 이 죽은 것과 같다. */
  const loseScheduled = async () => {
    await t.run(async (ctx) => {
      const jobs = await ctx.db.system.query("_scheduled_functions").take(1000);
      await Promise.all(
        jobs
          .filter(({ state }) => state.kind === "pending")
          .map(async ({ _id }) => await ctx.scheduler.cancel(_id)),
      );
    });
  };

  /** 이미 시각이 된 함수를 끝까지 돌린다. convex-test 가 트랜잭션마다 시각을 1ms 까지 올려 그만큼씩 넘긴다. */
  const settle = async () => {
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
  };

  /** 한 시간에 한 번 도는 두 정리를 부르고, 바로 예약된 일까지 끝낸다. */
  const cleanUp = async () => {
    await t.mutation(internal.cleanup.abandoned.run, {});
    await t.mutation(internal.cleanup.files.run, {});
    await settle();
  };

  return {
    ...{ t, author, stranger, blob, logs, reserve, reserveOne, upload, register, storeOne, remove },
    ...{ row, allRows, usage, leftovers, jumpTo, loseScheduled, settle, cleanUp },
  };
}

describe("예약", () => {
  it("종류를 적은 reserved 행과 id 로 만든 경로를 만들고 신고한 크기를 센다", async () => {
    const { reserve, row, usage } = await setUp();

    const [image, epub] = await reserve([
      png(30),
      { kind: "source-epub", contentType: "application/epub+zip", byteSize: 70 },
    ]);

    expect(await row(image!.fileId)).toMatchObject({
      kind: "image",
      pathname: `files/${image!.fileId}.png`,
      byteSize: 30,
      uploadExpiresAt: START + 10 * MINUTE,
      state: { kind: "reserved" },
    });
    expect(await row(epub!.fileId)).toMatchObject({
      kind: "source-epub",
      pathname: `files/${epub!.fileId}.epub`,
    });
    expect(image!.put).toEqual({
      pathname: `files/${image!.fileId}.png`,
      contentType: "image/png",
      maxBytes: 30,
      expiresAt: START + 10 * MINUTE,
    });
    expect(await usage()).toBe(100);
  });

  it("5 GB 까지 받고, 넘으면 행을 하나도 만들지 않고 거절한다", async () => {
    const { reserve, allRows, usage, stranger } = await setUp();
    await reserve([png(FILE_QUOTA_BYTES - 10)]);

    await expect(reserve([png(6), png(5)])).rejects.toMatchObject({
      data: { code: "file-quota-exceeded" },
    });
    expect(await allRows()).toHaveLength(1);
    expect(await usage()).toBe(FILE_QUOTA_BYTES - 10);

    await reserve([png(10)]);
    expect(await usage()).toBe(5_000_000_000);
    expect(await usage(stranger.id)).toBe(0);
  });

  it("한도 오류를 받아 낸 mutation 에도 사용량이 남지 않는다", async () => {
    const { t, author, usage } = await setUp();

    await t.run(async (ctx) => {
      const target = { ownerId: author.id, uploadExpiresAt: START };
      await reserveFiles(ctx, target, [png(FILE_QUOTA_BYTES + 1)]).catch(() => null);
    });

    expect(await usage()).toBe(0);
  });

  it("프로젝트를 주면 그 프로젝트의 파일로 찾을 수 있다", async () => {
    const { t, author } = await setUp();
    const { projects: projectId } = await seedBook(t, author.id);

    const found = await t.run(async (ctx) => {
      const target = { ownerId: author.id, projectId, uploadExpiresAt: START };
      const [file] = await reserveFiles(ctx, target, [png(1)]);
      const ofProject = await ctx.db
        .query("files")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(10);
      return ofProject.some(({ _id }) => _id === file!.fileId);
    });

    expect(found).toBe(true);
  });

  it.each([0, -1, 1.5, Number.NaN])("크기가 %d 이면 거절한다", async (byteSize) => {
    const { reserve, allRows } = await setUp();

    await expect(reserve([png(byteSize)])).rejects.toMatchObject({
      data: { code: "invalid-file-size" },
    });
    expect(await allRows()).toEqual([]);
  });
});

describe("등록", () => {
  it("stored 로 바꾸고 크기와 사용량을 Blob 이 답한 값으로 고친다", async () => {
    const { reserveOne, upload, register, row, usage } = await setUp();
    const file = await reserveOne(100);
    await upload(file, 40);

    await register(file);

    expect(await row(file.fileId)).toMatchObject({
      byteSize: 40,
      state: { kind: "stored", etag: `etag-${file.put.pathname}` },
    });
    expect(await usage()).toBe(40);
  });

  it("신고보다 크면 거절하고 아무것도 바꾸지 않는다", async () => {
    const { t, reserve, row, usage } = await setUp();
    const [fine, large] = await reserve([png(10), png(10)]);

    await expect(
      t.run(
        async (ctx) =>
          await registerFiles(ctx, [
            { fileId: fine!.fileId, head: { byteSize: 10, etag: "a" } },
            { fileId: large!.fileId, head: { byteSize: 11, etag: "b" } },
          ]),
      ),
    ).rejects.toMatchObject({ data: { code: "file-too-large" } });

    expect((await row(fine!.fileId))?.state).toEqual({ kind: "reserved" });
    expect((await row(large!.fileId))?.state).toEqual({ kind: "reserved" });
    expect(await usage()).toBe(20);
  });

  it("같은 파일을 한 번에 두 번 등록해 사용량을 줄일 수 없다", async () => {
    const { t, reserveOne, row, usage } = await setUp();
    const { fileId } = await reserveOne(1000);
    const once = { fileId, head: { byteSize: 1, etag: "a" } };

    await expect(
      t.run(async (ctx) => await registerFiles(ctx, [once, once])),
    ).rejects.toMatchObject({ data: { code: "file-repeated" } });
    expect((await row(fileId))?.state.kind).toBe("reserved");
    expect(await usage()).toBe(1000);
  });

  it("reserved 가 아니면 거절한다", async () => {
    const { storeOne, register, remove, row } = await setUp();
    const file = await storeOne();
    const notReserved = { data: { code: "file-not-reserved" } };

    await expect(register(file)).rejects.toMatchObject(notReserved);
    expect((await row(file.fileId))?.state.kind).toBe("stored");
    await remove([file.fileId]);
    await expect(register(file)).rejects.toMatchObject(notReserved);
    expect((await row(file.fileId))?.state.kind).toBe("deleting");
  });
});

describe("지우기 요청", () => {
  const expiresAt = START + 10 * MINUTE;

  it.each([
    { latest: "만료 1시간 뒤", now: START, notBefore: START, expected: expiresAt + HOUR },
    { latest: "지금", now: START + DAY, notBefore: START, expected: START + DAY },
    {
      latest: "부르는 쪽이 준 시각",
      now: START + DAY,
      notBefore: START + 2 * DAY,
      expected: START + 2 * DAY,
    },
  ])("셋 가운데 가장 늦은 $latest 로 적는다", async ({ now, notBefore, expected }) => {
    const { storeOne, remove, row, jumpTo } = await setUp();
    const { fileId } = await storeOne();
    jumpTo(now);

    await remove([fileId], { notBefore });

    expect((await row(fileId))?.state).toEqual({
      kind: "deleting",
      nextAttemptAt: expected,
      attempts: 0,
    });
  });

  it("다시 요청해도 처음 적은 시각을 바꾸지 않고, 없는 파일은 지나간다", async () => {
    const { storeOne, remove, row, jumpTo, loseScheduled, cleanUp, allRows } = await setUp();
    const { fileId } = await storeOne();
    await remove([fileId]);
    const before = await row(fileId);

    await remove([fileId], { notBefore: START + 10 * DAY });
    expect(await row(fileId)).toEqual(before);

    await loseScheduled();
    jumpTo(START + DAY);
    await cleanUp();
    await remove([fileId]);
    expect(await allRows()).toEqual([]);
  });

  it("기다리던 가져오기만 failed 가 되고, 어느 가져오기도 지운 파일을 가리키지 않는다", async () => {
    const { t, author, reserve, remove, jumpTo } = await setUp();
    const files = await reserve([png(1), png(1)]);
    const base = { ownerId: author.id, warnings: [], omittedWarnings: 0 };
    const [waiting, parsing] = await t.run(async ({ db }) => [
      await db.insert("imports", {
        ...base,
        requestKey: "waiting",
        fileId: files[0]!.fileId,
        progress: { status: "awaiting-upload" },
      }),
      await db.insert("imports", {
        ...base,
        requestKey: "parsing",
        fileId: files[1]!.fileId,
        progress: { status: "parsing", deadlineAt: START + HOUR },
      }),
    ]);

    jumpTo(START + MINUTE);
    await remove(files.map(({ fileId }) => fileId));

    const imports = await t.run(async ({ db }) => ({
      waiting: await db.get("imports", waiting!),
      parsing: await db.get("imports", parsing!),
    }));
    expect(imports.waiting?.progress).toEqual({
      status: "failed",
      finishedAt: START + MINUTE,
      error: "upload-not-finished",
    });
    expect(imports.waiting?.fileId).toBeUndefined();
    expect(imports.parsing?.progress).toEqual({ status: "parsing", deadlineAt: START + HOUR });
    expect(imports.parsing?.fileId).toBeUndefined();
  });

  it("정한 시각에 예약된 작업이 정리를 기다리지 않고 지운다", async () => {
    const { storeOne, remove, settle, allRows, blob } = await setUp();
    const { fileId } = await storeOne();
    await remove([fileId]);

    vi.advanceTimersByTime(69 * MINUTE);
    await settle();
    expect(blob.files.size).toBe(1);

    vi.advanceTimersByTime(MINUTE);
    await settle();
    expect(blob.files.size).toBe(0);
    expect(await allRows()).toEqual([]);
  });
});

describe("지우기 작업", () => {
  it("한 번에 100개까지 잡아 10분 미루고, 남은 것은 이어서 지운다", async () => {
    const { t, reserve, remove, allRows, usage, jumpTo, loseScheduled, settle } = await setUp();
    const files = await reserve(Array.from({ length: 101 }, () => png(1)));
    await remove(files.map(({ fileId }) => fileId));
    await loseScheduled();
    const now = START + DAY;
    jumpTo(now);

    await t.mutation(internal.cleanup.files.run, {});

    const claimed = (await allRows()).filter(
      ({ state }) => state.kind === "deleting" && state.nextAttemptAt === now + 10 * MINUTE,
    );
    expect(claimed).toHaveLength(100);
    expect(await usage()).toBe(101);

    await settle();
    expect(await allRows()).toEqual([]);
    expect(await usage()).toBe(0);
  });

  it("성공한 행만 없애고 그만큼만 사용량에서 뺀다", async () => {
    const { storeOne, remove, row, usage, jumpTo, loseScheduled, cleanUp, blob } = await setUp();
    const fine = await storeOne(10);
    const stuck = await storeOne(7);
    blob.undeletable.add(stuck.put.pathname);
    await remove([fine.fileId, stuck.fileId]);
    await loseScheduled();
    jumpTo(START + DAY);

    await cleanUp();

    expect(await row(fine.fileId)).toBeNull();
    expect((await row(stuck.fileId))?.state).toMatchObject({ kind: "deleting", attempts: 1 });
    expect(await usage()).toBe(7);
  });

  it("한 번에 지운 파일의 주인이 여럿이면 저마다 돌려받는다", async () => {
    const { t, author, stranger, storeOne, usage, remove, jumpTo, loseScheduled, cleanUp } =
      await setUp();
    const mine = await storeOne(10);
    const target = { ownerId: stranger.id, uploadExpiresAt: START + 10 * MINUTE };
    const later = { ...target, uploadExpiresAt: START + DAY };
    const [gone] = await t.run(async (ctx) => {
      await reserveFiles(ctx, later, [png(3)]);
      return await reserveFiles(ctx, target, [png(5)]);
    });
    await remove([mine.fileId, gone!.fileId]);
    await loseScheduled();
    jumpTo(START + 70 * MINUTE);

    await cleanUp();

    expect([await usage(author.id), await usage(stranger.id)]).toEqual([0, 3]);
  });

  it("Blob 이 죽어 있으면 1분부터 두 배씩 하루까지 늘리고, 되살아나면 지운다", async () => {
    const { storeOne, remove, row, allRows, usage, jumpTo, loseScheduled, cleanUp, blob, logs } =
      await setUp();
    const { fileId } = await storeOne();
    await remove([fileId]);
    await loseScheduled();
    blob.outage.isDown = true;
    jumpTo(START + DAY);

    const waits: number[] = [];
    for (let i = 0; i < 13; i++) {
      const now = Date.now();
      // biome-ignore lint/performance/noAwaitInLoops: 앞의 시도가 다음 시각을 정한다
      await cleanUp();
      const state = (await row(fileId))!.state as { nextAttemptAt: number };
      waits.push(Math.round((state.nextAttemptAt - now) / MINUTE));
      await loseScheduled();
      jumpTo(state.nextAttemptAt);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 1440, 1440]);
    expect(await usage()).toBe(10);
    // 열 번을 넘긴 뒤의 세 번만 오류로 알린다.
    expect(logs.error.calls).toEqual(
      Array.from({ length: 3 }, () => ['{"event":"files.delete_stuck","files":1}']),
    );

    blob.outage.isDown = false;
    await cleanUp();
    expect(await allRows()).toEqual([]);
    expect(blob.files.size).toBe(0);
    expect(await usage()).toBe(0);
  });

  it("실패하면 다음 시도를 예약해 1분 뒤에 스스로 다시 한다", async () => {
    const { storeOne, remove, allRows, jumpTo, loseScheduled, cleanUp, settle, blob } =
      await setUp();
    const { fileId } = await storeOne();
    await remove([fileId]);
    await loseScheduled();
    blob.outage.isDown = true;
    jumpTo(START + DAY);
    await cleanUp();
    blob.outage.isDown = false;

    vi.advanceTimersByTime(MINUTE);
    await settle();

    expect(await allRows()).toEqual([]);
  });

  it("FILE_DELETION_PAUSED 가 있으면 지우지 않고, 없애면 밀린 것을 지운다", async () => {
    const { t, storeOne, remove, allRows, jumpTo, loseScheduled, cleanUp, settle, blob } =
      await setUp();
    const { fileId } = await storeOne();
    await remove([fileId]);
    await loseScheduled();
    jumpTo(START + DAY);

    vi.stubEnv("FILE_DELETION_PAUSED", "true");
    await cleanUp();
    expect(blob.files.size).toBe(1);
    expect(await allRows()).toHaveLength(1);

    // 잡은 뒤에 멈춰도 지우지 않는다.
    vi.stubEnv("FILE_DELETION_PAUSED", "");
    await t.mutation(internal.cleanup.files.run, {});
    vi.stubEnv("FILE_DELETION_PAUSED", "true");
    await settle();
    expect(blob.files.size).toBe(1);

    vi.stubEnv("FILE_DELETION_PAUSED", "");
    jumpTo(START + 2 * DAY);
    await cleanUp();
    expect(blob.files.size).toBe(0);
    expect(await allRows()).toEqual([]);
  });

  it("지우는 사이에 백업으로 되살아난 stored 행은 건드리지 않는다", async () => {
    const { t, storeOne, row, usage } = await setUp();
    const { fileId } = await storeOne();

    await t.mutation(internal.cleanup.files.settle, { results: [{ fileId, isDeleted: true }] });

    expect((await row(fileId))?.state.kind).toBe("stored");
    expect(await usage()).toBe(10);
  });
});

describe("도중에 멈춘 경우", () => {
  it("예약한 뒤, 올리기 전", async () => {
    const world = await setUp();
    await world.reserveOne();

    world.jumpTo(START + 69 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual({ rows: 1, files: 0, bytes: 10 });

    world.jumpTo(START + 70 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual(nothing);
  });

  it("올린 뒤, 등록 전", async () => {
    const world = await setUp();
    await world.upload(await world.reserveOne());

    world.jumpTo(START + 69 * MINUTE);
    await world.cleanUp();
    expect((await world.allRows()).map(({ state }) => state.kind)).toEqual(["reserved"]);
    expect(await world.leftovers()).toEqual({ rows: 1, files: 1, bytes: 10 });

    world.jumpTo(START + 70 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual(nothing);
  });

  it("등록 action 도중. 다시 부르면 이어서 끝나고, 부르지 않으면 정리된다", async () => {
    const world = await setUp();
    const file = await world.reserveOne();
    await world.upload(file);
    // Blob 에 물은 뒤 mutation 을 부르기 전에 죽었다.
    await world.t.action(internal.blobStore.heads, { pathnames: [file.put.pathname] });
    expect(await world.leftovers()).toEqual({ rows: 1, files: 1, bytes: 10 });
    world.jumpTo(START + 70 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual(nothing);

    const again = await setUp();
    const retried = await again.reserveOne();
    await again.upload(retried);
    await again.t.action(internal.blobStore.heads, { pathnames: [retried.put.pathname] });
    await again.register(retried);
    again.jumpTo(START + DAY);
    await again.cleanUp();
    expect((await again.row(retried.fileId))?.state.kind).toBe("stored");
    expect(again.blob.files.size).toBe(1);
  });

  it("deleting 으로 바꾼 뒤, Blob 에서 지우기 전", async () => {
    const world = await setUp();
    const { fileId } = await world.storeOne();
    await world.remove([fileId]);
    await world.loseScheduled();
    // 지우기 작업이 파일을 잡았지만 action 이 돌지 못했다.
    world.jumpTo(START + 70 * MINUTE);
    await world.t.mutation(internal.cleanup.files.run, {});
    await world.loseScheduled();
    expect(world.blob.files.size).toBe(1);

    world.jumpTo(START + 79 * MINUTE);
    await world.cleanUp();
    expect(world.blob.files.size).toBe(1);

    world.jumpTo(START + 80 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual(nothing);
  });

  it("Blob 에서 지운 뒤, 행을 지우기 전", async () => {
    const world = await setUp();
    const { fileId, put } = await world.storeOne();
    await world.remove([fileId]);
    await world.loseScheduled();
    await world.t.action(internal.blobStore.del, { pathnames: [put.pathname] });
    expect(await world.leftovers()).toEqual({ rows: 1, files: 0, bytes: 10 });

    world.jumpTo(START + 70 * MINUTE);
    await world.cleanUp();
    expect(await world.leftovers()).toEqual(nothing);
  });
});

describe("등록과 버려진 업로드 정리의 경합", () => {
  it("등록이 먼저면 파일이 남는다", async () => {
    const { reserveOne, upload, register, row, jumpTo, cleanUp, blob } = await setUp();
    const file = await reserveOne();
    await upload(file);
    jumpTo(START + 70 * MINUTE);

    await register(file);
    await cleanUp();

    expect((await row(file.fileId))?.state.kind).toBe("stored");
    expect(blob.files.size).toBe(1);
  });

  it("정리가 먼저면 등록이 거절되고 파일이 없어진다", async () => {
    const { t, reserveOne, upload, register, allRows, jumpTo, settle, blob } = await setUp();
    const file = await reserveOne();
    await upload(file);
    jumpTo(START + 70 * MINUTE);

    await t.mutation(internal.cleanup.abandoned.run, {});
    await expect(register(file)).rejects.toMatchObject({ data: { code: "file-not-reserved" } });
    await settle();

    expect(await allRows()).toEqual([]);
    expect(blob.files.size).toBe(0);
  });
});

it("버려진 업로드가 100개를 넘어도 이어서 모두 정리한다", async () => {
  const { t, reserve, allRows, jumpTo, settle } = await setUp();
  await reserve(Array.from({ length: 101 }, () => png(1)));
  jumpTo(START + 70 * MINUTE);

  await t.mutation(internal.cleanup.abandoned.run, {});
  await settle();

  expect(await allRows()).toEqual([]);
});

describe("어긋남 점검", () => {
  it("행이 없는 파일과 파일이 없는 행을 세어 기록하고 아무것도 지우지 않는다", async () => {
    const { t, storeOne, reserveOne, allRows, blob, logs } = await setUp();
    const healthy = await storeOne();
    const lost = await storeOne();
    // 올리지 않은 예약은 파일이 없는 것이 맞다.
    await reserveOne();
    blob.files.delete(lost.put.pathname);
    const stray = { bytes: new Uint8Array(1), etag: "stray" };
    blob.files.set("files/unknown.png", stray);
    blob.files.set(healthy.put.pathname.replace(".png", ".jpg"), stray);
    const before = { rows: await allRows(), files: [...blob.files.keys()] };

    const drift = await t.action(internal.cleanup.drift.run, {});

    expect(drift).toEqual({ filesWithoutRow: 2, rowsWithoutFile: 1 });
    expect(logs.info.calls).toEqual([
      ['{"event":"files.drift","filesWithoutRow":2,"rowsWithoutFile":1}'],
      ['{"event":"files.stored","kind":"image","files":2,"bytes":20}'],
    ]);
    expect({ rows: await allRows(), files: [...blob.files.keys()] }).toEqual(before);
  });
});
