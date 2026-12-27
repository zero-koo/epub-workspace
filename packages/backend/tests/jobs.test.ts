import { type ApiFromModules, anyApi } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { internalMutation } from "../convex/_generated/server.js";
import { hashToken, type JobId } from "../convex/jobAccess.js";
import { failUnclaimed, storeTokenHash } from "../convex/jobs.js";
import { JOB_TIME_LIMIT_MS } from "../convex/lib/jobEnd.js";
import schema from "../convex/schema.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";

const { jobProbe } = anyApi as unknown as ApiFromModules<{
  jobProbe: typeof import("./jobProbe.js");
}>;

const NOW = Date.UTC(2026, 11, 27);
const DAY = 24 * 60 * 60 * 1000;
const deadlineAt = NOW + JOB_TIME_LIMIT_MS;
/** Convex 의 한 트랜잭션이 읽을 수 있는 크기. */
const LIMITS = { bytesRead: 16 * 1024 * 1024 };
const WORKER_URL = "https://worker.example";
const WORKER_SECRET = "작업자와 나눈 비밀";

interface Sent {
  url: string;
  authorization: string | null;
  redirect: string;
  body: { jobId: string; token: string; deadlineAt: number; convexUrl: string };
}

/** 받은 요청을 적고 정해 준 차례대로 답하는 작업자. 답이 `Error` 면 연결이 끊긴 것이다. */
function fakeWorker(...replies: (Error | number)[]) {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const request = new Request(input, init);
    sent.push({
      url: request.url,
      authorization: new Headers(init.headers).get("authorization"),
      redirect: init.redirect ?? "follow",
      body: await request.json(),
    });
    const reply = replies[sent.length - 1];
    if (reply === undefined) {
      throw new Error("정한 것보다 많이 불렀다");
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return new Response(null, { status: reply });
  });
  return sent;
}

/** `isDown` 이 고른 차례에만 예외로 끝나는 mutation. 배포의 초당 쓰기 한도에 걸린 것과 같다. */
function failing(
  original: typeof failUnclaimed | typeof storeTokenHash,
  isDown: (nth: number) => boolean,
) {
  const { _handler: run } = original as unknown as {
    _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
  };
  let nth = 0;
  return internalMutation(async (ctx, args) => {
    nth += 1;
    if (isDown(nth)) {
      throw new Error("Too many writes per second");
    }
    return await run(ctx, args);
  });
}

const logs: string[] = [];
const ends = () =>
  logs.map((line) => JSON.parse(line)).filter(({ event }) => event === "job.ended");

beforeEach(() => {
  // Convex 는 앞의 커밋보다 늦은 시각에 다음 함수를 돌린다. 준비를 먼저 끝내야 NOW 가 그대로 보인다.
  vi.useFakeTimers({ now: NOW - 1000 });
  vi.stubEnv("WORKER_URL", WORKER_URL);
  vi.stubEnv("WORKER_SECRET", encodeURIComponent(WORKER_SECRET));
  logs.length = 0;
  for (const level of ["debug", "error", "info", "log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...given: unknown[]) => {
      logs.push(given.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setUp(replaced: Record<string, unknown> = {}) {
  const blob = memoryBlob();
  const { t, author } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
    "../convex/jobProbe.ts": async () => await import("./jobProbe.js"),
    "../convex/jobs.ts": async () => ({
      ...(await import("../convex/jobs.js")),
      ...replaced,
    }),
  });

  /** 지금 할 때가 된 예약만 돌린다. */
  const settle = async () => {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  };
  /** 1초씩 보내며 그동안 때가 된 예약을 돌린다. */
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      vi.advanceTimersByTime(1000);
      // biome-ignore lint/performance/noAwaitInLoops: 앞의 예약이 끝나야 다음 예약이 생긴다
      await t.finishInProgressScheduledFunctions();
    }
  };
  const start = async (jobId: JobId) => {
    await t.run(async ({ db }) => {
      const importId = db.normalizeId("imports", jobId);
      if (importId !== null) {
        await db.patch("imports", importId, { progress: { status: "awaiting-upload" } });
      }
    });
    vi.setSystemTime(Math.max(NOW, Date.now()));
    await t.mutation(jobProbe.start, { jobId });
    await settle();
  };
  const progressOf = async (jobId: JobId) =>
    await t.run(async ({ db }) => (await db.get(jobId))?.progress);

  /** 올린 원본이 있고 프로젝트를 만들고 있는 가져오기. */
  const addImport = async (lifecycle: Doc<"projects">["lifecycle"] = { state: "importing" }) => {
    const book = await seedBook(t, author.id, lifecycle);
    const source = await t.run(async ({ db }) => {
      const fileId = await db.insert("files", {
        ownerId: author.id,
        kind: "source-epub",
        pathname: "files/source.epub",
        contentType: "application/epub+zip",
        byteSize: 1,
        uploadExpiresAt: NOW,
        state: { kind: "stored", etag: "x" },
      });
      await db.patch("imports", book.imports, { fileId });
      // 이 책의 내보내기는 여기서 보지 않는다.
      await db.delete("exports", book.exports);
      return fileId;
    });
    return { ...book, source };
  };
  const addExport = async () => {
    const book = await seedBook(t, author.id);
    await t.run(async ({ db }) => await db.delete("imports", book.imports));
    return book;
  };

  const everything = async () =>
    await t.run(async ({ db }) =>
      JSON.stringify([
        await db.system.query("_scheduled_functions").take(1000),
        ...(await Promise.all(
          (Object.keys(schema.tables) as (keyof typeof schema.tables)[]).map(
            async (table) => await db.query(table).take(1000),
          ),
        )),
      ]),
    );

  return { t, author, settle, pass, start, progressOf, addImport, addExport, everything };
}

describe("작업자 부르기", () => {
  it.each(["import", "export"] as const)("%s 작업을 약속한 모양으로 보낸다", async (kind) => {
    const { start, progressOf, addImport, addExport } = await setUp();
    const sent = fakeWorker(202);
    const jobId = kind === "import" ? (await addImport()).imports : (await addExport()).exports;

    await start(jobId);

    expect(sent).toEqual([
      {
        url: `${WORKER_URL}/jobs/${kind}`,
        authorization: `Bearer ${encodeURIComponent(WORKER_SECRET)}`,
        redirect: "manual",
        body: {
          jobId,
          token: expect.stringMatching(/^[0-9a-f]{64}$/u),
          deadlineAt,
          convexUrl: "https://backend.example",
        },
      },
    ]);
    expect(await progressOf(jobId)).toEqual({
      status: "pending",
      deadlineAt,
      tokenHash: await hashToken(sent[0]!.body.token),
    });
  });

  it("토큰 원문은 데이터베이스, 예약 인자, 로그에 없고 작업마다 다르다", async () => {
    const { t, start, addExport, everything } = await setUp();
    // 실패할 때 남기는 로그까지 본다.
    const sent = fakeWorker(500, 202, new Error("연결이 끊겼다"), 500);
    const [first, second] = [await addExport(), await addExport()];

    await start(first.exports);
    await t.mutation(api.jobs.claim, { jobId: first.exports, token: sent[0]!.body.token });
    await start(second.exports);

    const tokens = new Set(sent.map(({ body }) => body.token));
    expect(tokens.size).toBe(2);
    const kept = `${await everything()}${logs.join("\n")}`;
    // 해시와 로그가 이 안에 있어야 토큰이 없다는 확인이 뜻을 가진다.
    expect(kept).toContain(await hashToken(sent[0]!.body.token));
    expect(kept).toContain("jobs.worker_call_failed");
    for (const secret of [...tokens, encodeURIComponent(WORKER_SECRET), WORKER_URL]) {
      expect(kept).not.toContain(secret);
    }
  });

  it.each([[500], [401], [200], [307], [new Error("연결이 끊겼다")]])(
    "%s 이면 한 번 더 부르고, 받으면 작업이 이어진다",
    async (reply) => {
      const { start, progressOf, addExport } = await setUp();
      const sent = fakeWorker(reply, 202);
      const { exports: jobId } = await addExport();

      await start(jobId);

      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
      expect(await progressOf(jobId)).toMatchObject({ status: "pending" });
    },
  );

  it("두 번 다 실패하면 작업이 failed 가 되고, 늦게 온 작업자는 「끝남」을 받는다", async () => {
    const { t, start, progressOf, addExport } = await setUp();
    const sent = fakeWorker(503, new Error("연결이 끊겼다"));
    const { exports: jobId } = await addExport();

    await start(jobId);

    expect(sent).toHaveLength(2);
    expect(await progressOf(jobId)).toEqual({
      status: "failed",
      finishedAt: expect.any(Number),
      error: "worker-unreachable",
    });
    expect(await t.mutation(api.jobs.claim, { jobId, token: sent[0]!.body.token })).toEqual({
      ended: true,
    });
  });

  it("답하지 않는 작업자를 30초씩 두 번 기다리고 실패로 끝낸다", async () => {
    const { t, start, progressOf, addExport } = await setUp();
    const { exports: jobId } = await addExport();
    // 원래 것은 가짜 시계를 따르지 않는다.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    let calls = 0;
    vi.stubGlobal("fetch", async (_url: string, { signal }: RequestInit) => {
      calls += 1;
      await new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("끊었다")));
      });
    });

    const started = start(jobId);
    await vi.waitFor(() => expect(calls).toBe(1));
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(calls).toBe(2));
    await vi.advanceTimersByTimeAsync(30_000);
    await started;
    await t.finishInProgressScheduledFunctions();

    expect(calls).toBe(2);
    expect(await progressOf(jobId)).toMatchObject({ error: "worker-unreachable" });
  });

  it("답만 잃고 작업자가 이미 잡은 작업은 실패로 바꾸지 않는다", async () => {
    const { t, start, progressOf, addExport } = await setUp();
    const { exports: jobId } = await addExport();
    vi.stubGlobal("fetch", async (_url: string, { body }: { body: string }) => {
      await t.mutation(api.jobs.claim, { jobId, token: JSON.parse(body).token });
      throw new Error("답을 잃었다");
    });

    await start(jobId);

    expect(await progressOf(jobId)).toMatchObject({ status: "packaging", deadlineAt });
  });

  it.each([
    { WORKER_URL: undefined },
    { WORKER_SECRET: undefined },
    { WORKER_URL: "" },
    { WORKER_SECRET: "" },
  ])("%o 이면 부르지 않고 구별되는 실패가 된다", async (missing) => {
    for (const [name, value] of Object.entries(missing)) {
      vi.stubEnv(name, value);
    }
    const { start, progressOf, addExport, everything } = await setUp();
    const sent = fakeWorker();
    const { exports: jobId } = await addExport();

    await start(jobId);

    expect(sent).toEqual([]);
    expect(await progressOf(jobId)).toEqual({
      status: "failed",
      finishedAt: expect.any(Number),
      error: "worker-not-configured",
    });
    expect(ends()).toMatchObject([{ jobId, result: "failed", error: "worker-not-configured" }]);
    const kept = `${await everything()}${logs.join("\n")}`;
    expect(kept).not.toContain(WORKER_URL);
    expect(kept).not.toContain(encodeURIComponent(WORKER_SECRET));
  });
});

describe("사라진 호출", () => {
  const neverClaimed = {
    status: "failed",
    finishedAt: expect.any(Number),
    error: "worker-never-claimed",
  };

  it.each([
    ["import", "parsing"],
    ["export", "packaging"],
  ] as const)(
    "해시를 적다가 예외로 끝난 %s 작업을 1분 안에 다시 불러 이어 간다",
    async (kind, status) => {
      const { t, start, pass, progressOf, addImport, addExport } = await setUp({
        storeTokenHash: failing(storeTokenHash, (nth) => nth === 1),
      });
      const sent = fakeWorker(202);
      const jobId = kind === "import" ? (await addImport()).imports : (await addExport()).exports;

      await start(jobId);
      expect(sent).toHaveLength(0);
      expect(await progressOf(jobId)).toEqual({ status: "pending", deadlineAt });
      await pass(59);

      expect(sent).toHaveLength(1);
      const { token } = sent[0]!.body;
      expect(await t.mutation(api.jobs.claim, { jobId, token })).toEqual({
        ended: false,
        value: null,
      });
      // 다시 불러도 마감은 그대로다.
      expect(await progressOf(jobId)).toEqual({
        status,
        deadlineAt,
        tokenHash: await hashToken(token),
      });
    },
  );

  it("action 이 해시를 적기 전에 사라져도 다시 부른다", async () => {
    const { start, pass, addExport } = await setUp();
    const sent = fakeWorker(202);
    vi.spyOn(crypto, "getRandomValues").mockImplementationOnce(() => {
      throw new Error("action 이 사라졌다");
    });

    await start((await addExport()).exports);
    expect(sent).toHaveLength(0);
    await pass(59);

    expect(sent).toHaveLength(1);
  });

  it("action 이 해시를 적은 뒤에 사라지면 새 토큰으로 다시 부르고 앞의 토큰은 듣지 않는다", async () => {
    const { t, start, pass, progressOf, addExport } = await setUp({
      failUnclaimed: failing(failUnclaimed, (nth) => nth === 1),
    });
    const sent = fakeWorker(503, 503, 202);
    const { exports: jobId } = await addExport();

    await start(jobId);
    expect(await progressOf(jobId)).toMatchObject({ status: "pending" });
    // 앞의 호출이 아직 돌고 있을 수 있는 동안에는 부르지 않는다.
    await pass(60);
    expect(sent).toHaveLength(2);
    await pass(60);

    expect(sent).toHaveLength(3);
    const [lost, , current] = sent.map(({ body }) => body.token);
    await expect(t.mutation(api.jobs.claim, { jobId, token: lost! })).rejects.toThrow(
      "invalid-job-token",
    );
    expect(await t.mutation(api.jobs.claim, { jobId, token: current! })).toMatchObject({
      ended: false,
    });
  });

  it("작업자가 받기만 하고 잡지 않은 작업도 다시 부른다", async () => {
    const { start, pass, addExport } = await setUp();
    const sent = fakeWorker(202, 202);

    await start((await addExport()).exports);
    await pass(120);

    expect(sent).toHaveLength(2);
  });

  it("해시를 끝내 적지 못하면 네 번까지 부르고 구별되는 이유로 실패한다", async () => {
    const store = { storeTokenHash: failing(storeTokenHash, () => true) };
    const { t, start, pass, progressOf, addExport } = await setUp(store);
    const sent = fakeWorker();
    const { exports: jobId } = await addExport();

    await start(jobId);
    await pass(5 * 60);

    expect(sent).toHaveLength(0);
    expect(await progressOf(jobId)).toEqual(neverClaimed);
    const calls = await t.run(async ({ db }) =>
      (await db.system.query("_scheduled_functions").take(1000)).filter(({ name }) =>
        name.includes("callWorker"),
      ),
    );
    expect(calls).toHaveLength(4);
    expect(logs.join("\n")).toContain("jobs.worker_call_lost");
  });

  it("작업자가 끝내 잡지 않으면 마감보다 먼저 같은 이유로 실패한다", async () => {
    const { t, start, pass, progressOf, addExport } = await setUp();
    const sent = fakeWorker(202, 202, 202, 202);
    const { exports: jobId } = await addExport();

    await start(jobId);
    await pass(10 * 60);

    expect(sent).toHaveLength(4);
    expect(new Set(sent.map(({ body }) => body.token)).size).toBe(4);
    expect(await progressOf(jobId)).toEqual(neverClaimed);
    expect(await t.mutation(api.jobs.claim, { jobId, token: sent[3]!.body.token })).toEqual({
      ended: true,
    });
  });

  it("이미 잡은 작업은 마감까지 다시 부르지 않고 토큰도 그대로다", async () => {
    const { t, start, pass, progressOf, addExport } = await setUp();
    const sent = fakeWorker(202);
    const { exports: jobId } = await addExport();
    await start(jobId);
    await t.mutation(api.jobs.claim, { jobId, token: sent[0]!.body.token });
    const claimed = await progressOf(jobId);

    await pass(14 * 60);

    expect(sent).toHaveLength(1);
    expect(await progressOf(jobId)).toEqual(claimed);
  });

  it("다시 부르기로 한 뒤 새 해시를 적기 전에 잡으면, 잡은 쪽만 일한다", async () => {
    const { t, start, progressOf, addExport } = await setUp();
    const sent = fakeWorker(202);
    const { exports: jobId } = await addExport();
    await start(jobId);
    const { token } = sent[0]!.body;
    const tokenHash = await hashToken(token);

    await t.mutation(internal.jobs.recallIfLost, { jobId, round: 1, tokenHash });
    await t.mutation(api.jobs.claim, { jobId, token });
    const claimed = await progressOf(jobId);
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();

    expect(sent).toHaveLength(1);
    expect(await progressOf(jobId)).toEqual(claimed);
  });

  it("다시 부른 호출이 해시를 적다가 또 죽어도 이어서 부른다", async () => {
    const { start, pass, addExport } = await setUp({
      failUnclaimed: failing(failUnclaimed, (nth) => nth === 1),
      storeTokenHash: failing(storeTokenHash, (nth) => nth === 2),
    });
    const sent = fakeWorker(503, 503, 202);

    await start((await addExport()).exports);
    await pass(120);

    expect(sent).toHaveLength(3);
  });

  it("다시 부른 뒤에 늦게 시작한 앞의 호출은 토큰을 바꾸지도 작업자를 부르지도 않는다", async () => {
    const { t, start, pass, addExport } = await setUp({
      storeTokenHash: failing(storeTokenHash, (nth) => nth === 1),
    });
    const sent = fakeWorker(202);
    const { exports: jobId } = await addExport();
    await start(jobId);
    await pass(59);

    await t.action(internal.jobs.callWorker, { jobId, round: 1 });

    expect(sent).toHaveLength(1);
    expect(await t.mutation(api.jobs.claim, { jobId, token: sent[0]!.body.token })).toMatchObject({
      ended: false,
    });
  });

  it("늦게 실패한 앞의 호출은 새로 부른 작업을 실패로 바꾸지 않는다", async () => {
    const { t, start, settle, progressOf, addExport } = await setUp();
    const { exports: jobId } = await addExport();
    const tokens: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, { body }: { body: string }) => {
      const { token } = JSON.parse(body);
      tokens.push(token);
      if (tokens.length > 1) {
        return new Response(null, { status: token === tokens[0] ? 503 : 202 });
      }
      // 앞의 호출이 답을 기다리는 동안 새 호출이 해시를 바꾼다.
      const [tokenHash, newHash] = [await hashToken(token), await hashToken("새 토큰")];
      await t.mutation(internal.jobs.storeTokenHash, { jobId, round: 2, tokenHash, newHash });
      return new Response(null, { status: 503 });
    });

    await start(jobId);
    await settle();

    expect(tokens).toHaveLength(2);
    expect(await progressOf(jobId)).toEqual({
      status: "pending",
      deadlineAt,
      tokenHash: await hashToken("새 토큰"),
    });
  });

  it("다시 부를 때 쓴 토큰도 데이터베이스, 예약 인자, 로그에 없다", async () => {
    const { start, pass, addExport, everything } = await setUp({
      failUnclaimed: failing(failUnclaimed, (nth) => nth === 1),
    });
    const sent = fakeWorker(503, 503, 202);

    await start((await addExport()).exports);
    await pass(120);

    const tokens = new Set(sent.map(({ body }) => body.token));
    expect(tokens.size).toBe(2);
    const kept = `${await everything()}${logs.join("\n")}`;
    expect(kept).toContain("jobs.worker_call_lost");
    expect(kept).toContain(await hashToken(sent[2]!.body.token));
    for (const token of tokens) {
      expect(kept).not.toContain(token);
    }
  });
});

describe("시작", () => {
  it("이미 시작했거나 끝난 작업은 다시 시작하지 않는다", async () => {
    const { t, start, progressOf, addExport, addImport } = await setUp();
    const sent = fakeWorker(202);
    const { exports: jobId } = await addExport();
    await start(jobId);
    const { imports: running } = await addImport();
    const restart = async (id: JobId) => await t.mutation(jobProbe.start, { jobId: id });

    const pending = await progressOf(jobId);
    await expect(restart(jobId)).rejects.toThrow();
    await expect(restart(running)).rejects.toThrow();
    expect(await progressOf(jobId)).toEqual(pending);

    await t.mutation(api.jobs.claim, { jobId, token: sent[0]!.body.token });
    await expect(restart(jobId)).rejects.toThrow();
    const superseded = { status: "superseded", supplantedBy: jobId } as const;
    await t.run(async ({ db }) => await db.patch("exports", jobId, { progress: superseded }));
    await expect(restart(jobId)).rejects.toThrow();
    expect(await progressOf(jobId)).toEqual(superseded);
  });

  it("마감은 작업자의 가장 긴 시간과 호출 두 번보다 길고 버전을 지키는 1시간보다 짧다", () => {
    expect(JOB_TIME_LIMIT_MS).toBeGreaterThan((800 + 2 * 30) * 1000);
    expect(JOB_TIME_LIMIT_MS).toBeLessThan(60 * 60 * 1000);
  });
});

describe("작업 잡기", () => {
  it.each([
    ["import", "parsing"],
    ["export", "packaging"],
  ] as const)("%s 작업을 동시에 두 번 잡으면 하나만 성공한다", async (kind, status) => {
    const { t, start, progressOf, addImport, addExport } = await setUp();
    const sent = fakeWorker(202);
    const jobId = kind === "import" ? (await addImport()).imports : (await addExport()).exports;
    await start(jobId);
    const { token } = sent[0]!.body;
    const claim = async () => await t.mutation(api.jobs.claim, { jobId, token });

    const answers = await Promise.all([claim(), claim()]);

    expect(answers).toHaveLength(2);
    expect(answers).toEqual(
      expect.arrayContaining([{ ended: false, value: null }, { ended: true }]),
    );
    expect(await progressOf(jobId)).toEqual({
      status,
      deadlineAt,
      tokenHash: await hashToken(token),
    });
  });
});

describe("마감", () => {
  const expired = (at: number) => ({
    status: "failed",
    finishedAt: at,
    error: "deadline-exceeded",
  });

  it("시작할 때 예약한 함수가 마감에 작업을 실패로 끝낸다", async () => {
    const { t, author, start, progressOf, addExport } = await setUp();
    const sent = fakeWorker(202);
    const { exports: jobId, projects: projectId } = await addExport();
    await start(jobId);
    await t.mutation(api.jobs.claim, { jobId, token: sent[0]!.body.token });

    vi.advanceTimersByTime(deadlineAt - 1 - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect(await progressOf(jobId)).toMatchObject({ status: "packaging" });

    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(await progressOf(jobId)).toEqual(expired(deadlineAt));
    expect(ends()).toEqual([
      {
        ...{ event: "job.ended", kind: "export", jobId, projectId, userId: author.id },
        ...{ result: "failed", error: "deadline-exceeded", ms: JOB_TIME_LIMIT_MS },
      },
    ]);
  });

  it("끝난 작업과 마감이 남은 작업은 그대로 둔다", async () => {
    const { t, progressOf, addExport } = await setUp();
    const [done, running] = [(await addExport()).exports, (await addExport()).exports];
    const superseded = { status: "superseded", supplantedBy: running } as const;
    const pending = { status: "pending", deadlineAt: NOW + 1000 } as const;
    await t.run(async ({ db }) => {
      await db.patch("exports", done, { progress: superseded });
      await db.patch("exports", running, { progress: pending });
    });

    vi.setSystemTime(NOW);
    await t.mutation(internal.jobs.expire, { jobId: done });
    await t.mutation(internal.jobs.expire, { jobId: running });
    await t.mutation(internal.cleanup.jobs.run, {});

    expect(await progressOf(done)).toEqual(superseded);
    expect(await progressOf(running)).toEqual(pending);
  });

  it("실패한 가져오기는 이유만 남기고 프로젝트와 원본을 지운다", async () => {
    const { t, author, addImport } = await setUp();
    const { imports: jobId, projects, source } = await addImport();
    vi.setSystemTime(NOW);

    await t.mutation(internal.jobs.expire, { jobId });

    const [row, project, file, audits] = await t.run(async ({ db }) => [
      await db.get("imports", jobId),
      await db.get("projects", projects),
      await db.get("files", source),
      await db.query("auditLog").take(10),
    ]);
    expect(row).toMatchObject({ progress: expired(NOW) });
    expect(row).not.toHaveProperty("projectId");
    expect(row).not.toHaveProperty("fileId");
    expect(project).toMatchObject({ lifecycle: { state: "purging" } });
    expect(file).toMatchObject({ state: { kind: "deleting" } });
    expect(audits).toMatchObject([
      { actor: "system", action: "hard-delete", notes: "import-failed", targetId: projects },
    ]);

    vi.setSystemTime(NOW + 2 * 60 * 60 * 1000);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.cleanup.purge.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await t.run(async ({ db }) => [
      await db.get("projects", projects),
      await db.query("files").take(10),
      (await db.get("imports", jobId))?.ownerId,
    ]);
    expect(left).toEqual([null, [], author.id]);
  });

  it("이미 드러난 프로젝트는 지우지 않는다", async () => {
    const { t, addImport } = await setUp();
    const { imports: jobId, projects } = await addImport({ state: "active" });

    await t.mutation(internal.jobs.expire, { jobId });

    expect(await t.run(async ({ db }) => await db.get("projects", projects))).toMatchObject({
      lifecycle: { state: "active" },
    });
  });
});

describe("멈춘 작업 정리", () => {
  it("예약이 사라져도 마감이 지난 작업을 모든 상태에서 실패로 끝낸다", async () => {
    const { t, progressOf, addImport, addExport } = await setUp();
    const at = { deadlineAt: NOW };
    const jobIds: JobId[] = [];
    vi.setSystemTime(NOW);
    for (const status of ["pending", "parsing", "persisting"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: 행을 차례로 만든다
      const ids = [(await addImport()).imports, (await addImport()).imports];
      await t.run(async ({ db }) => {
        await Promise.all(
          ids.map((id) => db.patch("imports", id, { progress: { status, ...at } })),
        );
      });
      jobIds.push(...ids);
    }
    for (const progress of [
      { status: "pending", ...at },
      { status: "packaging", ...at },
      { status: "validating", ...at, sha256: "해시" },
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: 행을 차례로 만든다. 한 묶음보다 많다
      const ids = await Promise.all(Array.from({ length: 6 }, addExport));
      await t.run(async ({ db }) => {
        await Promise.all(ids.map(({ exports }) => db.patch("exports", exports, { progress })));
      });
      jobIds.push(...ids.map(({ exports }) => exports));
    }

    await t.mutation(internal.cleanup.jobs.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const progresses = await Promise.all(jobIds.map(progressOf));
    expect(progresses).toHaveLength(24);
    for (const progress of progresses) {
      expect(progress).toMatchObject({ status: "failed", error: "deadline-exceeded" });
    }
  });

  it("1 MB 가까운 가져오기가 쌓여도 읽기 한도 안에서 모두 끝낸다", async () => {
    const { t, settle, progressOf, addImport } = await setUp();
    const books = await Promise.all(Array.from({ length: 5 }, async () => await addImport()));
    const warnings = Array.from({ length: 500 }, () => ({ code: "x", message: "a".repeat(1900) }));
    await Promise.all(
      books.map(
        async ({ imports }) =>
          await t.run(async ({ db }) => {
            await db.patch("imports", imports, {
              progress: { status: "persisting", deadlineAt: NOW },
              warnings,
            });
          }),
      ),
    );
    vi.setSystemTime(NOW);

    await t.run(
      async (ctx) =>
        await ctx.runMutation(internal.cleanup.jobs.run, {}, { transactionLimits: LIMITS }),
    );
    await settle();
    await settle();

    const progresses = await Promise.all(
      books.map(async ({ imports }) => await progressOf(imports)),
    );
    expect(progresses.map((progress) => progress?.status)).toEqual(books.map(() => "failed"));
  });

  it("프로젝트 없이 끝난 가져오기 행만 30일 뒤에 지운다", async () => {
    const { t, author, settle } = await setUp();
    const { projects: projectId } = await seedBook(t, author.id);
    const old = NOW - 30 * DAY;
    const insert = async (
      progress: Doc<"imports">["progress"],
      fields: { projectId?: Id<"projects"> } = {},
    ) =>
      await t.run(
        async ({ db }) =>
          await db.insert("imports", {
            ...{ ...fields, ownerId: author.id, requestKey: "x", progress },
            ...{ warnings: [], omittedWarnings: 0 },
          }),
      );
    const failed = (finishedAt: number) =>
      ({ status: "failed", finishedAt, error: "deadline-exceeded" }) as const;
    const kept = [
      await insert(failed(old + 60_000)),
      await insert({ status: "done", finishedAt: old }, { projectId }),
      await insert({ status: "awaiting-upload" }),
    ];
    kept.push(
      await insert({ status: "duplicate", finishedAt: old + 60_000, duplicateOf: kept[0]! }),
    );
    // 한 묶음보다 많다.
    const removed = [
      ...(await Promise.all(Array.from({ length: 6 }, async () => await insert(failed(old))))),
      await insert({ status: "duplicate", finishedAt: old, duplicateOf: kept[0]! }),
    ];
    const exists = async (ids: readonly Id<"imports">[]) =>
      await t.run(
        async ({ db }) =>
          await Promise.all(ids.map(async (id) => (await db.get("imports", id)) !== null)),
      );

    vi.setSystemTime(NOW);
    await t.mutation(internal.cleanup.jobs.run, {});
    // 시계를 돌리면 남겨야 하는 행도 30일을 넘긴다.
    for (let round = 0; round < 5; round += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 스스로 다시 예약한 것을 차례로 돌린다
      await settle();
    }

    expect(await exists(removed)).toEqual(removed.map(() => false));
    expect(await exists(kept)).toEqual(kept.map(() => true));
  });
});
