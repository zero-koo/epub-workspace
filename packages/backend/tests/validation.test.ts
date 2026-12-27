import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { seedBook, twoAuthors } from "./fixtures.js";

type Backend = Awaited<ReturnType<typeof twoAuthors>>["t"];
type Issue = Doc<"validationResults">["issues"][number];

const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-26T12:00:00Z");
  // CI 는 UTC 라서 현지 날짜를 써도 드러나지 않는다.
  vi.stubEnv("TZ", "Asia/Seoul");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const claim = (t: Backend, projectId: Id<"projects">) =>
  t.mutation(internal.validation.claimRun, { projectId });

async function claimTimes(t: Backend, projectId: Id<"projects">, times: number) {
  const claims: boolean[] = [];
  for (let run = 0; run < times; run += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 실행을 센 뒤에 다음을 잡는다.
    claims.push(await claim(t, projectId));
  }
  return claims;
}

const counters = (t: Backend) =>
  t.run(async ({ db }) => ({
    projects: (await db.query("validationRuns").take(100)).map(({ projectId, date, count }) => ({
      projectId,
      date,
      count,
    })),
    owners: (await db.query("usageDays").take(100)).map(
      ({ ownerId, date, exports, validations }) => ({ ownerId, date, exports, validations }),
    ),
  }));

describe("하루 검증 횟수", () => {
  it("한 번 잡으면 프로젝트와 작가를 함께 센다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);

    expect(await claimTimes(t, projectId, 2)).toEqual([true, true]);

    expect(await counters(t)).toEqual({
      projects: [{ projectId, date: "2026-12-26", count: 2 }],
      owners: [{ ownerId: author.id, date: "2026-12-26", exports: 0, validations: 2 }],
    });
  });

  it("50번까지 잡고 그 뒤는 거절하며 세지 않는다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);

    expect(await claimTimes(t, projectId, 52)).toEqual([
      ...new Array<boolean>(50).fill(true),
      false,
      false,
    ]);

    const { projects, owners } = await counters(t);
    expect(projects).toMatchObject([{ count: 50 }]);
    expect(owners).toMatchObject([{ validations: 50 }]);
  });

  it("작가가 한도에 닿으면 새 프로젝트로도 못 잡고, 다른 작가는 잡는다", async () => {
    const { t, author, stranger } = await twoAuthors();
    const first = await seedBook(t, author.id);
    const second = await seedBook(t, author.id);
    const theirs = await seedBook(t, stranger.id);
    await claimTimes(t, first.projects, 50);

    expect(await claim(t, second.projects)).toBe(false);
    expect(await claim(t, theirs.projects)).toBe(true);

    const { projects, owners } = await counters(t);
    expect(projects.map(({ projectId, count }) => [projectId, count])).toEqual([
      [first.projects, 50],
      [theirs.projects, 1],
    ]);
    expect(owners.map(({ ownerId, validations }) => [ownerId, validations])).toEqual([
      [author.id, 50],
      [stranger.id, 1],
    ]);
  });

  it("프로젝트만 한도에 닿아도 거절하고 작가를 세지 않는다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);
    const date = "2026-12-26";
    await t.run(async ({ db }) => {
      await db.insert("validationRuns", { projectId, date, count: 50 });
      await db.insert("usageDays", { ownerId: author.id, date, exports: 3, validations: 7 });
    });

    expect(await claim(t, projectId)).toBe(false);

    expect(await counters(t)).toEqual({
      projects: [{ projectId, date, count: 50 }],
      owners: [{ ownerId: author.id, date, exports: 3, validations: 7 }],
    });
  });

  it("같은 날의 내보내기 수를 건드리지 않는다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);
    const day = { ownerId: author.id, date: "2026-12-26", exports: 3 };
    await t.run(async ({ db }) => {
      await db.insert("usageDays", { ...day, validations: 0 });
    });

    await claim(t, projectId);

    expect((await counters(t)).owners).toEqual([{ ...day, validations: 1 }]);
  });

  it("UTC 자정에 다시 0부터 센다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);
    await claimTimes(t, projectId, 50);
    vi.setSystemTime("2026-12-26T23:59:59.999Z");
    expect(await claim(t, projectId)).toBe(false);

    vi.setSystemTime("2026-12-27T00:00:00Z");
    expect(await claim(t, projectId)).toBe(true);

    const { projects, owners } = await counters(t);
    expect(projects.map(({ date, count }) => [date, count])).toEqual([
      ["2026-12-26", 50],
      ["2026-12-27", 1],
    ]);
    expect(owners.map(({ date, validations }) => [date, validations])).toEqual([
      ["2026-12-26", 50],
      ["2026-12-27", 1],
    ]);
  });
});

const issuesOf = (severity: Issue["severity"], count: number): Issue[] =>
  Array.from({ length: count }, (_, index) => ({
    severity,
    code: "RSC-005",
    message: `${severity} ${index}`,
  }));

const store = (t: Backend, sha256: string, issues: Issue[], omittedIssues = 0) =>
  t.mutation(internal.validation.storeResult, { sha256, issues, omittedIssues });

const read = (t: Backend, sha256: string) => t.query(internal.validation.cachedResult, { sha256 });

describe("검증 캐시", () => {
  it("저장한 해시로만 읽힌다", async () => {
    const { t } = await twoAuthors();
    const issue: Issue = {
      severity: "error",
      code: "RSC-005",
      message: "잘못된 속성",
      path: "OEBPS/ch1.xhtml",
      line: 3,
      column: 7,
    };
    await store(t, "aaa", [issue]);
    await store(t, "bbb", []);

    expect(await read(t, "aaa")).toEqual({ issues: [issue], omittedIssues: 0 });
    expect(await read(t, "bbb")).toEqual({ issues: [], omittedIssues: 0 });
    expect(await read(t, "ccc")).toBeNull();
  });

  it("어긋난 인자는 문구를 오류에 담지 않고 거절한다", async () => {
    const { t } = await twoAuthors();
    const issue = { severity: "error", message: "새면 안 되는 원고" } as Issue;

    const error: unknown = await store(t, "aaa", [issue]).catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({ data: { code: "invalid-arguments" } });
    expect(String(error)).not.toContain(issue.message);
  });

  it("500개는 모두 저장한다", async () => {
    const { t } = await twoAuthors();
    const issues = issuesOf("error", 500);
    await store(t, "aaa", issues);

    expect(await read(t, "aaa")).toEqual({ issues, omittedIssues: 0 });
  });

  it("500개를 넘으면 심각한 것부터 남기고 넘친 수를 적는다", async () => {
    const { t } = await twoAuthors();
    const warnings = issuesOf("warning", 501);
    const [fatal, error] = [issuesOf("fatal", 1), issuesOf("error", 1)];
    await store(t, "aaa", [...warnings, ...error, ...fatal]);

    expect(await read(t, "aaa")).toEqual({
      issues: [...fatal, ...error, ...warnings.slice(0, 498)],
      omittedIssues: 3,
    });
  });

  it("부르는 쪽이 먼저 자른 수를 더한다", async () => {
    const { t } = await twoAuthors();
    await store(t, "aaa", issuesOf("error", 502), 10);

    expect(await read(t, "aaa")).toMatchObject({ omittedIssues: 12 });
  });

  it("문구와 경로가 아주 길어도 잘라서 500개를 저장한다", async () => {
    const { t } = await twoAuthors();
    const long = { message: "가".repeat(5000), path: "나".repeat(5000), line: 1, column: 1 };
    await store(
      t,
      "aaa",
      issuesOf("error", 500).map((issue) => ({ ...issue, ...long })),
    );

    const cached = await read(t, "aaa");
    expect(cached?.issues).toHaveLength(500);
    expect(cached?.issues[0]).toMatchObject({
      message: "가".repeat(500),
      path: "나".repeat(150),
    });
  });

  it("이모지 가운데가 잘려도 저장한다", async () => {
    const { t } = await twoAuthors();
    await store(t, "aaa", [
      { severity: "error", code: "RSC-005", message: `${"a".repeat(499)}😀` },
    ]);

    expect((await read(t, "aaa"))?.issues[0]?.message).toBe("a".repeat(499));
  });

  it("같은 해시를 다시 저장하면 새 결과 하나만 남고 30일을 다시 센다", async () => {
    const { t } = await twoAuthors();
    await store(t, "aaa", issuesOf("error", 1));
    vi.setSystemTime(Date.now() + 20 * DAY_MS);
    await store(t, "aaa", []);

    vi.setSystemTime(Date.now() + 20 * DAY_MS);
    await t.mutation(internal.cleanup.validation.run, {});

    expect(await read(t, "aaa")).toEqual({ issues: [], omittedIssues: 0 });
  });
});

describe("검증 캐시 정리", () => {
  it("30일 지난 것만 한 번에 다 못 지워도 끝까지 지운다", async () => {
    const { t } = await twoAuthors();
    const now = Date.now();
    const agedAt = (sha256: string, ranAt: number) => ({
      sha256,
      issues: [],
      omittedIssues: 0,
      ranAt,
    });
    await t.run(async ({ db }) => {
      await Promise.all(
        [
          ...Array.from({ length: 25 }, (_, index) =>
            agedAt(`old-${index}`, now - 30 * DAY_MS - 1 - index),
          ),
          agedAt("month", now - 30 * DAY_MS + 60_000),
          agedAt("today", now),
        ].map((row) => db.insert("validationResults", row)),
      );
    });

    await t.mutation(internal.cleanup.validation.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));

    const left = await t.run(({ db }) => db.query("validationResults").take(100));
    expect(left.map(({ sha256 }) => sha256)).toEqual(["month", "today"]);
  });

  it("1 MiB 에 가까운 결과가 모여 있어도 읽기 한도 안에서 끝까지 지운다", async () => {
    const { t } = await twoAuthors();
    const long = { message: "가".repeat(500), path: "나".repeat(150), line: 1, column: 1 };
    const issues = issuesOf("error", 500).map((issue) => ({ ...issue, ...long }));
    await Promise.all(
      Array.from({ length: 12 }, async (_, index) => await store(t, `old-${index}`, issues)),
    );
    vi.setSystemTime(Date.now() + 31 * DAY_MS);

    const limits = { transactionLimits: { bytesRead: 16 * 1024 * 1024 } };
    await t.run(async (ctx) => {
      await ctx.runMutation(internal.cleanup.validation.run, {}, limits);
    });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));

    expect(await t.run(({ db }) => db.query("validationResults").first())).toBeNull();
  });
});
