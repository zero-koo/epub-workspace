// biome-ignore-all lint/performance/noAwaitInLoops: 저장은 앞 저장의 버전을 이어받아 차례로 해야 한다

import { getDocumentSize } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { seedBook, twoAuthors } from "./fixtures.js";

const NOW = Date.UTC(2026, 11, 26);
const HOUR = 60 * 60 * 1000;

type Backend = Awaited<ReturnType<typeof twoAuthors>>["t"];
type Author = Pick<Awaited<ReturnType<typeof twoAuthors>>["author"], "as">;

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

/** 텍스트는 적고 UTF-8 로 정확히 `bytes` 바이트인 본문. */
const docOfBytes = (bytes: number) => {
  const doc = (alt: string) =>
    JSON.stringify({ type: "doc", content: [{ type: "paragraph", attrs: { alt } }] });
  const rest = bytes - new TextEncoder().encode(doc("")).length;
  return doc("가".repeat(Math.floor(rest / 3)) + "a".repeat(rest % 3));
};

const setUp = async () => {
  const { t, author, ...others } = await twoAuthors();
  const projectId = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const chapterId = await author.as.mutation(api.chapters.create, { projectId, title: "1화" });
  return { t, author, projectId, chapterId, ...others };
};

const projectVersionOf = async (t: Backend, projectId: Id<"projects">) =>
  await t.run(async ({ db }) => {
    const revision = await db
      .query("projectRevisions")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .unique();
    return revision!.projectVersion;
  });

/** 테스트가 만든 버전, 본문, 일감 전부. */
const rowsOf = async (t: Backend) =>
  await t.run(async ({ db }) => ({
    versions: await db.query("chapterVersions").take(100),
    bodies: await db.query("chapterBodies").take(100),
    purges: await db.query("chapterPurges").take(100),
  }));

const stateOf = async (t: Backend, projectId: Id<"projects">) => ({
  ...(await rowsOf(t)),
  chapters: await t.run(async ({ db }) => await db.query("chapters").take(100)),
  projectVersion: await projectVersionOf(t, projectId),
});

const isCurrent = ({ supersededAt }: Doc<"chapterVersions">) => supersededAt === undefined;

describe("chapters.create", () => {
  it("빈 본문을 버전 1 로 가진 챕터를 책의 끝에 만들고 projectVersion 을 1 올린다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const before = await projectVersionOf(t, projectId);

    const second = await author.as.mutation(api.chapters.create, { projectId, title: "2화" });

    expect(await author.as.query(api.chapters.list, { projectId })).toMatchObject([
      { _id: chapterId, title: "1화", isDraft: false },
      { _id: second, title: "2화", isDraft: false },
    ]);
    const { doc, ...rest } = await author.as.query(api.chapters.getBody, { chapterId: second });
    expect(JSON.parse(doc)).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
    expect(rest).toEqual({ docSchemaVersion: 1, version: 1 });
    expect(await projectVersionOf(t, projectId)).toBe(before + 1);
  });
});

describe("챕터 제목", () => {
  it("300자까지 받고, 그런 챕터 8 192개를 한 트랜잭션에서 읽을 수 있다", async () => {
    const { author, projectId, chapterId } = await setUp();
    const title = "𠮷".repeat(300);

    await author.as.mutation(api.chapters.rename, { chapterId, title });
    await author.as.mutation(api.chapters.create, { projectId, title });

    const chapters = await author.as.query(api.chapters.list, { projectId });
    expect(chapters.map((chapter) => chapter.title)).toEqual([title, title]);
    expect(getDocumentSize(chapters[0]!) * 8192).toBeLessThan(16 * 1024 * 1024);
  });

  it("넘으면 create 와 rename 이 거절하고 아무것도 쓰지 않는다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const title = "𠮷".repeat(301);
    const tooLong = { data: { code: "field-too-long", field: "title", max: 300 } };
    const before = await stateOf(t, projectId);

    await expect(
      author.as.mutation(api.chapters.create, { projectId, title }),
    ).rejects.toMatchObject(tooLong);
    await expect(
      author.as.mutation(api.chapters.rename, { chapterId, title }),
    ).rejects.toMatchObject(tooLong);

    expect(await stateOf(t, projectId)).toEqual(before);
  });
});

describe("chapters.list", () => {
  it("다른 프로젝트의 챕터는 섞이지 않는다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    await seedBook(t, author.id);

    const chapters = await author.as.query(api.chapters.list, { projectId });

    expect(chapters.map(({ _id }) => _id)).toEqual([chapterId]);
  });

  it("본문을 읽지 않는다", async () => {
    const { author, projectId, chapterId } = await setUp();
    await author.as.mutation(api.chapters.save, {
      chapterId,
      doc: paragraphs("가".repeat(100_000)),
      baseVersion: 1,
    });
    // 본문 하나(약 300 KB)보다 훨씬 작은 읽기 한도다.
    const limits = { transactionLimits: { bytesRead: 10_000 } };

    const chapters = await author.as.run(
      async (ctx) => await ctx.runQuery(api.chapters.list, { projectId }, limits),
    );

    expect(chapters.map(({ _id }) => _id)).toEqual([chapterId]);
    await expect(
      author.as.run(async (ctx) => await ctx.runQuery(api.chapters.getBody, { chapterId }, limits)),
    ).rejects.toThrow("Read too much data");
  });
});

describe("저장", () => {
  it("저장마다 버전과 본문이 한 줄씩 늘고 앞의 버전만 밀려난다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const texts = ["첫 줄", "둘째 줄", "셋째 줄"];
    const startVersion = await projectVersionOf(t, projectId);

    for (const [index, text] of texts.entries()) {
      const baseVersion = index + 1;
      vi.setSystemTime(NOW + baseVersion * 1000);
      const result = await author.as.mutation(api.chapters.save, {
        chapterId,
        doc: paragraphs(text),
        baseVersion,
      });

      expect(result).toEqual({ stale: false, version: baseVersion + 1 });
      const { versions, bodies } = await rowsOf(t);
      expect(versions.map(({ version }) => version)).toEqual(
        Array.from({ length: baseVersion + 1 }, (_, i) => i + 1),
      );
      expect(bodies).toHaveLength(baseVersion + 1);
      expect(versions.filter(isCurrent).map(({ version }) => version)).toEqual([baseVersion + 1]);
      expect(versions.at(-2)!.supersededAt).toBe(versions.at(-1)!.savedAt);
      expect(versions.at(-1)!.savedAt).toBeGreaterThanOrEqual(NOW + baseVersion * 1000);
      expect(await author.as.query(api.chapters.currentVersion, { chapterId })).toBe(
        baseVersion + 1,
      );
      expect(await author.as.query(api.chapters.getBody, { chapterId })).toEqual({
        doc: paragraphs(text),
        docSchemaVersion: 1,
        version: baseVersion + 1,
      });
      expect(await projectVersionOf(t, projectId)).toBe(startVersion + baseVersion);
    }

    const { versions, bodies } = await rowsOf(t);
    const docs = new Map(bodies.map(({ _id, doc }) => [_id, doc]));
    expect(versions.slice(1).map(({ bodyId }) => docs.get(bodyId))).toEqual(
      texts.map((text) => paragraphs(text)),
    );
  });

  it("한 챕터를 저장해도 다른 챕터의 버전은 그대로다", async () => {
    const { author, projectId, chapterId } = await setUp();
    const other = await author.as.mutation(api.chapters.create, { projectId, title: "2화" });

    await author.as.mutation(api.chapters.save, {
      chapterId,
      doc: paragraphs("가"),
      baseVersion: 1,
    });

    expect(await author.as.query(api.chapters.currentVersion, { chapterId: other })).toBe(1);
  });

  it("save 는 autosave 로, saveManual 은 메모와 함께 manual 로 남는다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const doc = paragraphs("가");
    const startVersion = await projectVersionOf(t, projectId);

    await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });
    await author.as.mutation(api.chapters.saveManual, {
      chapterId,
      doc,
      baseVersion: 2,
      memo: "초고",
    });
    expect(await projectVersionOf(t, projectId)).toBe(startVersion + 2);
    await author.as.mutation(api.chapters.saveManual, { chapterId, doc, baseVersion: 3 });
    expect(await projectVersionOf(t, projectId)).toBe(startVersion + 3);

    const { versions } = await rowsOf(t);
    expect(versions.slice(1).map(({ source, memo }) => ({ source, memo }))).toEqual([
      { source: "autosave", memo: undefined },
      { source: "manual", memo: "초고" },
      { source: "manual", memo: undefined },
    ]);
  });

  it.each(["save", "saveManual"] as const)(
    "%s 는 현재와 다른 baseVersion 이면 아무것도 쓰지 않고 현재 버전을 알린다",
    async (name) => {
      const { t, author, projectId, chapterId } = await setUp();
      await author.as.mutation(api.chapters.save, {
        chapterId,
        doc: paragraphs("먼저 저장한 탭"),
        baseVersion: 1,
      });
      const before = await stateOf(t, projectId);

      for (const baseVersion of [1, 3]) {
        const result = await author.as.mutation(api.chapters[name], {
          chapterId,
          doc: paragraphs("늦은 탭"),
          baseVersion,
        });
        expect(result).toEqual({ stale: true, version: 2 });
      }

      expect(await stateOf(t, projectId)).toEqual(before);
    },
  );

  it("메모는 500자까지 받고 넘으면 아무것도 쓰지 않는다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const saveWith = async (memo: string, baseVersion: number) =>
      await author.as.mutation(api.chapters.saveManual, {
        chapterId,
        doc: paragraphs("가"),
        baseVersion,
        memo,
      });

    expect(await saveWith("𠮷".repeat(500), 1)).toEqual({ stale: false, version: 2 });
    const before = await stateOf(t, projectId);
    await expect(saveWith("가".repeat(501), 2)).rejects.toMatchObject({
      data: { code: "memo-too-long" },
    });
    expect(await stateOf(t, projectId)).toEqual(before);
  });

  it("같은 baseVersion 으로 동시에 저장하면 하나만 저장된다", async () => {
    const { t, author, chapterId } = await setUp();

    const results = await Promise.all(
      ["한 탭", "다른 탭"].map((text) =>
        author.as.mutation(api.chapters.save, { chapterId, doc: paragraphs(text), baseVersion: 1 }),
      ),
    );

    expect(results).toHaveLength(2);
    expect(results.filter(({ stale }) => !stale)).toHaveLength(1);
    expect((await rowsOf(t)).versions).toHaveLength(2);
  });

  it("단어를 띄어쓰기, 문단, 줄바꿈으로 나눠 세고 마크로는 나누지 않는다", async () => {
    const { t, author, chapterId } = await setUp();
    const text = (value: string, ...marks: string[]) => ({
      type: "text",
      text: value,
      ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
    });
    const doc = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [text("오늘은 비"), text("가", "bold"), text(" 온다.")] },
        {
          type: "blockquote",
          content: [
            { type: "paragraph", content: [text("그"), { type: "hard_break" }, text("래")] },
          ],
        },
        { type: "paragraph" },
        { type: "paragraph", content: [text("끝")] },
      ],
    });

    await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });

    expect((await rowsOf(t)).versions.at(-1)!.wordCount).toBe(6);
  });
});

describe("본문 검사", () => {
  it.each([
    ["1 000 000바이트", docOfBytes(1_000_000)],
    ["25만 자", paragraphs("가".repeat(125_000), "가".repeat(125_000))],
    ["25만 자(두 코드 유닛 글자를 하나로 센다)", paragraphs("𠮷".repeat(125_001))],
    ["짝이 맞는 서로게이트", String.raw`{"type":"doc","attrs":{"a":"\ud842\udfb7"}}`],
    ["서로게이트처럼 적은 평범한 글", paragraphs(String.raw`\ud800`)],
  ])("%s 는 받은 문자열 그대로 저장된다", async (_, doc) => {
    const { author, chapterId } = await setUp();

    await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });

    const saved = await author.as.query(api.chapters.getBody, { chapterId });
    expect(saved.doc === doc).toBe(true);
  });

  const rejected: [string, string, string][] = [
    ["1 000 001바이트", docOfBytes(1_000_001), "body-too-large"],
    [
      "여러 문단에 나눈 250 001자",
      paragraphs("가".repeat(125_000), "가".repeat(125_001)),
      "text-too-long",
    ],
    ["빈 문자열", "", "invalid-json"],
    ["JSON 이 아닌 문자열", "비밀 원고", "invalid-json"],
    ["짝 없는 서로게이트(이스케이프)", paragraphs("\ud842"), "lone-surrogate"],
    [
      "속성에 든 짝 없는 서로게이트",
      String.raw`{"type":"doc","attrs":{"a":"\udfb7"}}`,
      "lone-surrogate",
    ],
    ["키에 든 짝 없는 서로게이트", String.raw`{"type":"doc","\ud842":1}`, "lone-surrogate"],
  ];

  it.each(rejected)("%s 는 거절하고 아무것도 쓰지 않는다", async (_, doc, code) => {
    const { t, author, projectId, chapterId } = await setUp();
    const before = await stateOf(t, projectId);

    for (const name of ["save", "saveManual"] as const) {
      const saving = author.as.mutation(api.chapters[name], { chapterId, doc, baseVersion: 1 });
      await expect(saving).rejects.toMatchObject({ data: { code } });
      await expect(saving).rejects.not.toThrow("원고");
    }

    expect(await stateOf(t, projectId)).toEqual(before);
  });

  it("깊게 중첩한 본문도 호출 스택을 넘기지 않는다", async () => {
    const { author, chapterId } = await setUp();
    const depth = 50_000;
    const doc = `${'{"content":['.repeat(depth)}${"]}".repeat(depth)}`;

    expect(
      await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 }),
    ).toMatchObject({ stale: false });
  });
});

describe("chapters.rename, setDraft", () => {
  it("고친 것만 바뀌고 projectVersion 이 1씩 오른다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const before = await author.as.query(api.chapters.list, { projectId });
    const startVersion = await projectVersionOf(t, projectId);

    await author.as.mutation(api.chapters.rename, { chapterId, title: "프롤로그" });
    expect(await projectVersionOf(t, projectId)).toBe(startVersion + 1);
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
    expect(await projectVersionOf(t, projectId)).toBe(startVersion + 2);

    expect(await author.as.query(api.chapters.list, { projectId })).toEqual([
      { ...before[0], title: "프롤로그", isDraft: true },
    ]);
  });

  it("같은 값이면 projectVersion 이 그대로다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const before = await stateOf(t, projectId);

    await author.as.mutation(api.chapters.rename, { chapterId, title: "1화" });
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: false });

    expect(await stateOf(t, projectId)).toEqual(before);
  });
});

const readsOf = (who: Author, chapterId: Id<"chapters">) => ({
  getBody: () => who.as.query(api.chapters.getBody, { chapterId }),
  currentVersion: () => who.as.query(api.chapters.currentVersion, { chapterId }),
});
const writesOf = (who: Author, chapterId: Id<"chapters">) => ({
  save: () =>
    who.as.mutation(api.chapters.save, { chapterId, doc: paragraphs("가"), baseVersion: 1 }),
  // 오래된 저장도 버전 번호를 알려 주지 않아야 한다.
  staleSave: () =>
    who.as.mutation(api.chapters.save, { chapterId, doc: paragraphs("가"), baseVersion: 0 }),
  saveManual: () =>
    who.as.mutation(api.chapters.saveManual, { chapterId, doc: paragraphs("가"), baseVersion: 1 }),
  rename: () => who.as.mutation(api.chapters.rename, { chapterId, title: "빼앗은 챕터" }),
  setDraft: () => who.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true }),
  remove: () => who.as.mutation(api.chapters.remove, { chapterId }),
});
const projectCallsOf = (who: Author, projectId: Id<"projects">) => ({
  create: () => who.as.mutation(api.chapters.create, { projectId, title: "끼워 넣은 챕터" }),
  list: () => who.as.query(api.chapters.list, { projectId }),
});

/** `code` 오류로 거절되지 않은 호출의 이름. */
const notRejectedWith = async (code: string, calls: Record<string, () => Promise<unknown>>) => {
  const results = await Promise.all(
    Object.entries(calls).map(async ([name, call]) => {
      const [result] = await Promise.allSettled([call()]);
      return { name, code: result.status === "rejected" ? result.reason.data?.code : "성공" };
    }),
  );
  return results.filter((result) => result.code !== code);
};

describe("삭제", () => {
  /** 버전이 `count` 개인 챕터를 지운 책. */
  const setUpRemoved = async (count: number) => {
    const book = await setUp();
    const { author, chapterId } = book;
    for (let baseVersion = 1; baseVersion < count; baseVersion += 1) {
      await author.as.mutation(api.chapters.save, {
        chapterId,
        doc: paragraphs(`${baseVersion}`),
        baseVersion,
      });
    }
    await author.as.mutation(api.chapters.remove, { chapterId });
    return book;
  };
  const cleanUp = async (t: Backend) => {
    await t.mutation(internal.cleanup.chapters.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };

  it("바로 목록에서 빠지고 1시간 뒤로 적은 일감이 생기며 projectVersion 이 1 오른다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const other = await author.as.mutation(api.chapters.create, { projectId, title: "2화" });
    const startVersion = await projectVersionOf(t, projectId);

    await author.as.mutation(api.chapters.remove, { chapterId });

    const chapters = await author.as.query(api.chapters.list, { projectId });
    expect(chapters.map(({ _id }) => _id)).toEqual([other]);
    const { purges } = await rowsOf(t);
    expect(purges).toMatchObject([{ projectId, chapterId }]);
    expect(purges[0]!.dueAt - NOW).toBeGreaterThanOrEqual(HOUR);
    expect(purges[0]!.dueAt - NOW).toBeLessThan(HOUR + 1000);
    expect(await projectVersionOf(t, projectId)).toBe(startVersion + 1);
  });

  it("1시간이 되기 전에는 정리 작업이 버전과 본문을 남긴다", async () => {
    const { t } = await setUpRemoved(3);
    const before = await rowsOf(t);
    expect(before.versions).toHaveLength(3);
    expect(before.bodies).toHaveLength(3);
    vi.setSystemTime(before.purges[0]!.dueAt - 1);

    await cleanUp(t);

    expect(await rowsOf(t)).toEqual(before);
  });

  it("남아 있는 동안 지운 챕터는 주인에게도 없는 챕터와 같다", async () => {
    const { t, author, projectId, chapterId } = await setUpRemoved(2);
    const before = await stateOf(t, projectId);
    expect(before.versions).toHaveLength(2);

    expect(
      await notRejectedWith("not-found", {
        ...readsOf(author, chapterId),
        ...writesOf(author, chapterId),
      }),
    ).toEqual([]);

    expect(await author.as.query(api.chapters.list, { projectId })).toEqual([]);
    expect(await stateOf(t, projectId)).toEqual(before);
  });

  it("1시간이 지나면 한 번에 10개까지 지우고 끝나면 일감도 지운다", async () => {
    const { t } = await setUpRemoved(23);
    vi.setSystemTime((await rowsOf(t)).purges[0]!.dueAt);
    const left = async () => {
      const { versions, bodies, purges } = await rowsOf(t);
      return [versions.length, bodies.length, purges.length];
    };

    await t.mutation(internal.cleanup.chapters.run, {});
    expect(await left()).toEqual([13, 13, 1]);
    const runNext = async () => {
      vi.advanceTimersToNextTimer();
      await t.finishInProgressScheduledFunctions();
    };
    await runNext();
    expect(await left()).toEqual([3, 3, 1]);
    await runNext();
    expect(await left()).toEqual([0, 0, 0]);
  });

  it("본문과 메모가 상한까지 찬 버전 10개도 한 트랜잭션의 한도 안에서 지운다", async () => {
    const { t, author, chapterId } = await setUp();
    for (let baseVersion = 1; baseVersion <= 10; baseVersion += 1) {
      await author.as.mutation(api.chapters.saveManual, {
        chapterId,
        doc: docOfBytes(1_000_000),
        baseVersion,
        memo: "𠮷".repeat(500),
      });
    }
    // 첫 묶음 10개가 모두 상한까지 찬 버전이 되게 빈 첫 버전을 뺀다.
    const [first] = (await rowsOf(t)).versions;
    await t.run(async ({ db }) => {
      await db.delete("chapterBodies", first!.bodyId);
      await db.delete("chapterVersions", first!._id);
    });
    await author.as.mutation(api.chapters.remove, { chapterId });
    vi.setSystemTime(NOW + 2 * HOUR);
    const limits = { bytesRead: 16 * 1024 * 1024, bytesWritten: 16 * 1024 * 1024 };

    await t.run(
      async (ctx) =>
        await ctx.runMutation(internal.cleanup.chapters.run, {}, { transactionLimits: limits }),
    );

    expect((await rowsOf(t)).versions).toEqual([]);
  });

  it("버전이 딱 10개여도 일감까지 없어진다", async () => {
    const { t } = await setUpRemoved(10);
    vi.setSystemTime(NOW + 2 * HOUR);

    await cleanUp(t);

    expect(await rowsOf(t)).toEqual({ versions: [], bodies: [], purges: [] });
  });

  it("지운 챕터를 모두 정리하고 남은 챕터와 때가 안 된 챕터는 건드리지 않는다", async () => {
    const { t, author, projectId, chapterId } = await setUp();
    const add = async (title: string) =>
      await author.as.mutation(api.chapters.create, { projectId, title });
    const [second, later, kept] = [await add("2화"), await add("3화"), await add("4화")];
    await author.as.mutation(api.chapters.remove, { chapterId });
    await author.as.mutation(api.chapters.remove, { chapterId: second });
    vi.setSystemTime(NOW + HOUR / 2);
    await author.as.mutation(api.chapters.remove, { chapterId: later });
    vi.setSystemTime(NOW + HOUR + 1000);

    await cleanUp(t);

    const { versions, bodies, purges } = await rowsOf(t);
    expect(versions.map((version) => version.chapterId)).toEqual([later, kept]);
    expect(bodies.map(({ _id }) => _id)).toEqual(versions.map(({ bodyId }) => bodyId));
    expect(purges.map((purge) => purge.chapterId)).toEqual([later]);
  });
});

describe("접근", () => {
  const allCallsOf = (
    who: Author,
    book: { chapters: Id<"chapters">; projects: Id<"projects"> },
  ) => ({
    ...readsOf(who, book.chapters),
    ...writesOf(who, book.chapters),
    ...projectCallsOf(who, book.projects),
  });

  it("남의 챕터와 없는 챕터에 같은 오류를 내고 아무것도 쓰지 않는다", async () => {
    const { t, author, stranger } = await twoAuthors();
    const book = await seedBook(t, author.id);
    const before = await stateOf(t, book.projects);

    expect(await notRejectedWith("not-found", allCallsOf(stranger, book))).toEqual([]);
    expect(await stateOf(t, book.projects)).toEqual(before);

    await t.run(async ({ db }) => {
      await db.delete("chapters", book.chapters);
      await db.delete("projects", book.projects);
    });
    expect(await notRejectedWith("not-found", allCallsOf(author, book))).toEqual([]);
  });

  it.each([
    { state: "importing" },
    { state: "trashed", deletedAt: 1 },
    { state: "purging" },
  ] as const)("$state 인 자기 프로젝트의 챕터에도 같은 오류를 낸다", async (lifecycle) => {
    const { t, author } = await twoAuthors();
    const book = await seedBook(t, author.id, lifecycle);

    expect(await notRejectedWith("not-found", allCallsOf(author, book))).toEqual([]);
  });

  it("로그아웃이면 모두 예외다", async () => {
    const { t, author, loggedOut } = await twoAuthors();
    const book = await seedBook(t, author.id);

    expect(await notRejectedWith("unauthenticated", allCallsOf({ as: loggedOut }, book))).toEqual(
      [],
    );
  });
});
