import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIB = 1024 * 1024;
/** 정각도 자정도 아니어서 구간의 경계와 단계의 경계가 어긋난다. */
const NOW = Date.UTC(2026, 11, 26, 12, 30);

type Source = Doc<"chapterVersions">["source"];
interface Superseded {
  at: number;
  source?: Source;
  savedAt?: number;
  doc?: string;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const textOf = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

async function setUp() {
  const { t, author } = await twoAuthors();
  const projectId = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const newChapter = async () =>
    await author.as.mutation(api.chapters.create, { projectId, title: "1화" });

  /** 밀려난 버전들. 적은 순서대로 id 를 준다. */
  const addSuperseded = async (chapterId: Id<"chapters">, superseded: Superseded[]) =>
    await t.run(
      async ({ db }) =>
        await Promise.all(
          superseded.map(
            async ({ at, source = "autosave", savedAt = at - 1000, doc = "{}" }, index) => {
              const bodyId = await db.insert("chapterBodies", { projectId, doc });
              return await db.insert("chapterVersions", {
                ...{ projectId, chapterId, bodyId, source, savedAt, supersededAt: at },
                ...{ version: index + 2, docSchemaVersion: 1, wordCount: 0 },
              });
            },
          ),
        ),
    );

  const rows = async () =>
    await t.run(async ({ db }) => ({
      versions: await db.query("chapterVersions").take(10_000),
      bodies: await db.query("chapterBodies").take(10_000),
    }));
  /** 챕터에 남은 밀려난 버전의 `supersededAt`. */
  const left = async (chapterId: Id<"chapters">) =>
    (await rows()).versions
      .filter((version) => version.chapterId === chapterId)
      .flatMap(({ supersededAt }) => supersededAt ?? [])
      .toSorted((a, b) => a - b);
  /** 본문이 없는 버전과 버전이 없는 본문. */
  const unpaired = async () => {
    const { versions, bodies } = await rows();
    const used = new Set(versions.map(({ bodyId }) => bodyId));
    const existing = new Set(bodies.map(({ _id }) => _id));
    return [
      ...versions.filter(({ bodyId }) => !existing.has(bodyId)),
      ...bodies.filter(({ _id }) => !used.has(_id)),
    ];
  };

  const cleanUp = async () => {
    await t.mutation(internal.cleanup.autosaves.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  return {
    ...{ t, author, projectId, chapterId: await newChapter(), newChapter },
    ...{ addSuperseded, rows, left, unpaired, cleanUp },
  };
}

const today = (hour: number, minute = 0) => Date.UTC(2026, 11, 26, hour, minute);
const december = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour, minute);

describe("단계별 보존", () => {
  it("1시간은 모두, 24시간은 시간마다, 7일은 날마다 가장 먼저 밀려난 것만 남는다", async () => {
    const { chapterId, addSuperseded, left, unpaired, cleanUp } = await setUp();
    const kept = [
      // 7일 단계. 가장 오래된 날은 7일이 안 된 부분에서 고른다.
      december(19, 12, 32),
      december(20, 0),
      december(24, 23, 59),
      december(25, 3),
      // 24시간 단계
      december(25, 12, 40),
      december(25, 13),
      today(0, 5),
      today(10, 59),
      today(11, 0),
      // 1시간 단계
      today(11, 31),
      today(11, 32),
      today(12, 0),
      today(12, 29),
    ];
    const expired = [
      december(9, 0),
      december(19, 12, 29),
      december(19, 12, 33),
      december(20, 0, 1),
      december(20, 23, 59),
      december(25, 4),
      december(25, 12, 10),
      december(25, 12, 41),
      december(25, 13, 59),
      today(0, 6),
      today(11, 1),
      today(11, 30),
    ];
    await addSuperseded(
      chapterId,
      [...expired, ...kept].map((at) => ({ at })),
    );

    await cleanUp();

    expect(await left(chapterId)).toEqual(kept);
    expect(await unpaired()).toEqual([]);
  });

  it("열흘 전에 저장하고 오늘 밀려난 본문이 남는다", async () => {
    vi.setSystemTime(NOW - 10 * DAY);
    const { t, author, chapterId, cleanUp } = await setUp();
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, doc: textOf("열흘 전의 원고"), baseVersion: 1 },
    });
    vi.setSystemTime(NOW - 2 * HOUR);
    await author.as.mutation(api.chapters.save, { chapterId, doc: textOf("실수"), baseVersion: 2 });
    vi.setSystemTime(NOW - 2 * HOUR + MINUTE);
    await author.as.mutation(api.chapters.save, {
      chapterId,
      doc: textOf("새 글"),
      baseVersion: 3,
    });
    vi.setSystemTime(NOW);

    await cleanUp();

    const docs = await t.run(async ({ db }) => await db.query("chapterBodies").take(10));
    // 버전 1 은 열흘 전에 밀려났고, 「실수」는 원고와 같은 시간에 나중에 밀려났다.
    expect(docs.map(({ doc }) => doc)).toEqual([textOf("열흘 전의 원고"), textOf("새 글")]);
  });

  it("오래된 현재 버전과 autosave 가 아닌 버전은 남고, 구간의 하나로 치지도 않는다", async () => {
    const { chapterId, addSuperseded, rows, unpaired, cleanUp } = await setUp();
    const sources = ["manual", "import", "pre-import-overwrite"] as const;
    const protectedIds = await addSuperseded(
      chapterId,
      [NOW - 100 * DAY, today(8, 1), today(8, 2)].flatMap((at) =>
        sources.map((source) => ({ at, source })),
      ),
    );
    const [autosave, second] = await addSuperseded(chapterId, [
      { at: today(8, 30) },
      { at: today(8, 31) },
    ]);
    const current = (await rows()).versions.find(({ supersededAt }) => supersededAt === undefined)!;
    vi.setSystemTime(NOW + HOUR);

    await cleanUp();

    const ids = (await rows()).versions.map(({ _id }) => _id);
    expect(new Set(ids)).toEqual(new Set([current._id, ...protectedIds, autosave]));
    expect(ids).not.toContain(second);
    expect(await unpaired()).toEqual([]);
  });

  it("몇 달 동안 저장하지 않은 챕터의 현재 버전이 남는다", async () => {
    const { rows, cleanUp } = await setUp();
    const before = await rows();
    vi.setSystemTime(NOW + 100 * DAY);

    await cleanUp();

    expect(await rows()).toEqual(before);
  });

  it("챕터마다 따로 센다", async () => {
    const { chapterId, newChapter, addSuperseded, left, cleanUp } = await setUp();
    const other = await newChapter();
    await addSuperseded(chapterId, [{ at: today(8, 1) }, { at: today(8, 3) }]);
    await addSuperseded(other, [{ at: today(8, 2) }, { at: today(8, 4) }]);

    await cleanUp();

    expect(await left(chapterId)).toEqual([today(8, 1)]);
    expect(await left(other)).toEqual([today(8, 2)]);
  });

  it("같은 순간에 밀려난 버전이 여럿이면 하나만 남는다", async () => {
    const { chapterId, addSuperseded, left, cleanUp } = await setUp();
    await addSuperseded(chapterId, [{ at: today(8) }, { at: today(8) }, { at: today(8) }]);

    await cleanUp();

    expect(await left(chapterId)).toEqual([today(8)]);
  });

  it("한 시간마다 돌려도 하루의 첫 본문이 7일 동안 남는다", async () => {
    const { chapterId, addSuperseded, left, cleanUp } = await setUp();
    const first = today(13, 5);
    // 앞으로 하루 동안 10분마다 밀려난다.
    await addSuperseded(
      chapterId,
      Array.from({ length: 65 }, (_, index) => ({ at: first + index * 10 * MINUTE })),
    );

    for (let now = NOW + DAY; now <= first + 7 * DAY; now += HOUR) {
      vi.setSystemTime(now);
      // biome-ignore lint/performance/noAwaitInLoops: 정리는 차례로 돈다
      await cleanUp();
      expect((await left(chapterId))[0]).toBe(first);
    }
    expect(await left(chapterId)).toEqual([first]);

    vi.setSystemTime(first + 7 * DAY + 1);
    await cleanUp();
    expect(await left(chapterId)).toEqual([]);
  });
});

describe("나눠 지우기", () => {
  it("남길 버전이 여러 쪽이어도 끝까지 가고, 한 번에 10개까지만 지우며, 다시 돌려도 같다", async () => {
    const { t, addSuperseded, newChapter, rows, unpaired, cleanUp } = await setUp();
    const keptIds: Id<"chapterVersions">[] = [];
    // 오래된 쪽 두 쪽 반은 모두 남길 것이고, 지울 것은 맨 뒤에 있다.
    for (let index = 0; index < 250; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 챕터를 차례로 만든다
      const [id] = await addSuperseded(await newChapter(), [{ at: december(25, 1) }]);
      keptIds.push(id!);
    }
    const [first] = await addSuperseded(
      await newChapter(),
      Array.from({ length: 35 }, (_, index) => ({ at: today(8, index) })),
    );
    keptIds.push(first!);

    const counts = [(await rows()).versions.length];
    await t.mutation(internal.cleanup.autosaves.run, {});
    counts.push((await rows()).versions.length);
    while (vi.getTimerCount() > 0) {
      vi.advanceTimersToNextTimer();
      // biome-ignore lint/performance/noAwaitInLoops: 예약된 실행을 하나씩 본다
      await t.finishInProgressScheduledFunctions();
      counts.push((await rows()).versions.length);
    }

    const steps = counts.slice(1).map((count, index) => counts[index]! - count);
    expect(Math.max(...steps)).toBeLessThanOrEqual(10);
    const after = await rows();
    const superseded = after.versions.filter(({ supersededAt }) => supersededAt !== undefined);
    expect(new Set(superseded.map(({ _id }) => _id))).toEqual(new Set(keptIds));
    expect(await unpaired()).toEqual([]);

    await cleanUp();
    expect(await rows()).toEqual(after);
  });

  it("도중에 끊겨도 다음 실행이 같은 결과를 낸다", async () => {
    const { t, chapterId, addSuperseded, left, unpaired, cleanUp } = await setUp();
    await addSuperseded(
      chapterId,
      Array.from({ length: 30 }, (_, index) => ({ at: today(8, index) })),
    );
    // 이어서 할 예약을 돌리지 않는다.
    await t.mutation(internal.cleanup.autosaves.run, {});
    vi.clearAllTimers();
    const remaining = (await left(chapterId)).length;
    expect(remaining).toBeGreaterThan(1);
    expect(remaining).toBeLessThan(30);
    expect(await unpaired()).toEqual([]);

    await cleanUp();

    expect(await left(chapterId)).toEqual([today(8, 0)]);
    expect(await unpaired()).toEqual([]);
  });

  it("본문이 상한까지 찬 버전과 볼 버전이 한도보다 많아도 한 트랜잭션의 한도 안에서 지운다", async () => {
    const { t, chapterId, addSuperseded, left } = await setUp();
    await addSuperseded(
      chapterId,
      Array.from({ length: 4200 }, (_, index) => ({
        at: today(8) + index,
        doc: index < 20 ? "a".repeat(1_000_000) : "{}",
      })),
    );
    const transactionLimits = {
      ...{ bytesRead: 16 * MIB, bytesWritten: 16 * MIB },
      databaseQueries: 4096,
    };

    await t.run(
      async (ctx) =>
        await ctx.runMutation(internal.cleanup.autosaves.run, {}, { transactionLimits }),
    );

    expect((await left(chapterId)).length).toBeLessThan(4200);
  });
});

it("진행 중인 내보내기가 읽는 버전은 그 뒤에 아무리 저장해도 1시간 동안 남는다", async () => {
  const { t, author, projectId, chapterId, cleanUp } = await setUp();
  const save = async (text: string, baseVersion: number) =>
    await author.as.mutation(api.chapters.save, { chapterId, doc: textOf(text), baseVersion });
  // 내보내는 버전이 구간의 첫 버전이 아니게 한다. 1시간 규칙만이 이 버전을 지킨다.
  await save("먼저 밀려날 본문", 1);
  await save("내보내는 본문", 2);
  const { _id: versionId, bodyId } = await t.run(
    async ({ db }) =>
      (await db
        .query("chapterVersions")
        .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", chapterId))
        .order("desc")
        .first())!,
  );
  await t.run(async ({ db }) => {
    await db.insert("exports", {
      projectId,
      options: { includeDrafts: false, validate: false },
      baseProjectVersion: 3,
      chapters: [{ chapterId, versionId, title: "1화", isDraft: false }],
      book: { title: "책", language: "ko", metadata: { subjects: [], contributors: [] } },
      progress: { status: "packaging", deadlineAt: NOW + HOUR - MINUTE },
    });
  });
  const exported = async () =>
    await t.run(async ({ db }) => [
      await db.get("chapterVersions", versionId),
      await db.get("chapterBodies", bodyId),
    ]);
  await save("내보내는 도중의 저장", 3);
  await save("또 저장", 4);

  vi.setSystemTime(NOW + HOUR - MINUTE);
  await cleanUp();
  expect(await exported()).toMatchObject([
    { _id: versionId },
    { _id: bodyId, doc: textOf("내보내는 본문") },
  ]);

  vi.setSystemTime(NOW + HOUR + MINUTE);
  await cleanUp();
  expect(await exported()).toEqual([null, null]);
});
