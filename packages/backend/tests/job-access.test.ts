// @vitest-environment node

/** 작업자가 부르는 함수가 그 작업의 프로젝트에만 닿는지 본다(ADR-0021 결정 4). */

import { type ApiFromModules, anyApi, makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../convex/_generated/dataModel.js";
import { hashToken, type JobId } from "../convex/jobAccess.js";
import schema from "../convex/schema.js";
import { backendFiles, isJobFunction, publicFunctions } from "./audit.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { get as probeGet } from "./jobProbe.js";

const { jobProbe } = anyApi as unknown as ApiFromModules<{
  jobProbe: typeof import("./jobProbe.js");
}>;

const NOW = Date.UTC(2026, 11, 27);
const deadlineAt = NOW + 60_000;
const token = "맞는 토큰";
const ended = { ended: true };
const invalidToken = { data: { code: "invalid-job-token" } };
const deadlineExceeded = { data: { code: "job-deadline-exceeded" } };
const notFound = { data: { code: "not-found" } };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof setUp>>;

async function setUp() {
  const { t, author } = await twoAuthors({
    "../convex/jobProbe.ts": async () => await import("./jobProbe.js"),
  });

  /** 도는 작업이 둘 있는 책. 토큰은 작업마다 다르다. */
  const addBook = async (
    { tokens, lifecycle }: { tokens: string; lifecycle?: Doc<"projects">["lifecycle"] } = {
      tokens: token,
    },
  ) => {
    const book = await seedBook(t, author.id, lifecycle);
    const tokenHash = await hashToken(tokens);
    await t.run(async ({ db }) => {
      const progress = { status: "pending", tokenHash, deadlineAt } as const;
      await db.patch("exports", book.exports, { progress });
      await db.patch("imports", book.imports, { progress });
    });
    return book;
  };

  const everything = async () =>
    await t.run(
      async ({ db }) =>
        await Promise.all(
          (Object.keys(schema.tables) as (keyof typeof schema.tables)[]).map(
            async (table) => await db.query(table).take(1000),
          ),
        ),
    );

  return { t, author, addBook, everything };
}

const callers: Record<string, ({ t }: World, credentials: Credentials) => Promise<unknown>> = {
  jobQuery: async ({ t }, credentials) => await t.query(jobProbe.read, credentials),
  jobMutation: async ({ t }, credentials) => await t.mutation(jobProbe.write, credentials),
  jobAction: async ({ t }, credentials) => await t.action(jobProbe.act, credentials),
};
interface Credentials {
  jobId: JobId;
  token: string;
}

describe.each(Object.entries(callers))("%s", (_name, call) => {
  it.each(["exports", "imports"] as const)("%s 작업과 그 프로젝트를 준다", async (table) => {
    const world = await setUp();
    const book = await world.addBook();

    expect(await call(world, { jobId: book[table], token })).toMatchObject({
      ended: false,
      value: {
        kind: table === "exports" ? "export" : "import",
        id: book[table],
        projectId: book.projects,
      },
    });
  });

  it("틀린 토큰, 다른 작업의 토큰, 해시를 보낸 것은 거절하고 아무것도 쓰지 않는다", async () => {
    const world = await setUp();
    const { exports: jobId } = await world.addBook();
    await world.addBook({ tokens: "다른 작업의 토큰" });
    const before = await world.everything();

    const wrongTokens = ["", "틀린 토큰", "다른 작업의 토큰", await hashToken(token)];
    await Promise.all(
      wrongTokens.map(
        async (wrong) =>
          await expect(call(world, { jobId, token: wrong })).rejects.toMatchObject(invalidToken),
      ),
    );
    expect(await world.everything()).toEqual(before);
  });

  it("모양이 틀린 인자는 토큰을 오류에 담지 않고 거절한다", async () => {
    const world = await setUp();
    const { exports: jobId, projects } = await world.addBook();
    const secret = "새면 안 되는 토큰";
    const malformed: object[] = [
      { jobId, token: secret, extra: 1 },
      { token: secret },
      { jobId: 1, token: secret },
      { jobId: projects, token: secret },
      { jobId, token: [secret] },
    ];
    const before = await world.everything();

    const errors = await Promise.all(
      malformed.map(
        async (args): Promise<unknown> =>
          await call(world, args as Credentials).catch((error: unknown) => error),
      ),
    );
    expect(errors).toHaveLength(malformed.length);
    for (const error of errors) {
      expect(error).toMatchObject({ data: { code: "invalid-job-arguments" } });
      expect(String(error)).not.toContain(secret);
    }
    expect(await world.everything()).toEqual(before);
  });

  it("아직 토큰을 만들지 않은 작업은 어떤 토큰도 받지 않는다", async () => {
    const world = await setUp();
    const { exports: jobId } = await seedBook(world.t, world.author.id);

    await expect(call(world, { jobId, token })).rejects.toMatchObject(invalidToken);
  });

  it("끝났거나 밀려난 작업에는 「끝남」이라고 답하고 아무것도 쓰지 않는다", async () => {
    const world = await setUp();
    const { exports: exportId, imports: importId } = await world.addBook();
    const validation = { status: "pass" as const, issues: [], omittedIssues: 0 };
    const exportEnds: Doc<"exports">["progress"][] = [
      { status: "done", finishedAt: NOW, validation },
      { status: "failed", finishedAt: NOW, error: "deadline-exceeded" },
      { status: "superseded", supplantedBy: exportId },
    ];
    const importEnds: Doc<"imports">["progress"][] = [
      { status: "done", finishedAt: NOW },
      { status: "failed", finishedAt: NOW, error: "deadline-exceeded" },
      { status: "duplicate", finishedAt: NOW, duplicateOf: importId },
    ];
    const answers: unknown[] = [];
    const callAndCompare = async (jobId: JobId) => {
      const before = await world.everything();
      answers.push(await call(world, { jobId, token }));
      expect(await world.everything()).toEqual(before);
    };

    for (const progress of exportEnds) {
      // biome-ignore lint/performance/noAwaitInLoops: 같은 행을 차례로 바꾼다
      await world.t.run(async ({ db }) => await db.patch("exports", exportId, { progress }));
      await callAndCompare(exportId);
    }
    for (const progress of importEnds) {
      // biome-ignore lint/performance/noAwaitInLoops: 같은 행을 차례로 바꾼다
      await world.t.run(async ({ db }) => await db.patch("imports", importId, { progress }));
      await callAndCompare(importId);
    }
    await world.t.run(async ({ db }) => await db.delete("exports", exportId));
    await callAndCompare(exportId);

    expect(answers).toEqual(Array.from({ length: 7 }, () => ended));
  });

  it.each([{ state: "trashed", deletedAt: NOW }, { state: "purging" }] as const)(
    "프로젝트가 $state 이면 「끝남」이라고 답한다",
    async (lifecycle) => {
      const world = await setUp();
      const { exports: jobId } = await world.addBook({ tokens: token, lifecycle });
      const before = await world.everything();

      expect(await call(world, { jobId, token })).toEqual(ended);
      expect(await world.everything()).toEqual(before);
    },
  );
});

describe("마감", () => {
  it.each(["jobMutation", "jobAction"])("%s 는 마감부터 거절하고 쓰지 않는다", async (name) => {
    const world = await setUp();
    const { exports: jobId } = await world.addBook();
    const call = async () => await callers[name]?.(world, { jobId, token });

    vi.setSystemTime(deadlineAt - 1);
    expect(await call()).toHaveProperty("ended", false);

    vi.setSystemTime(deadlineAt);
    const before = await world.everything();
    await expect(call()).rejects.toMatchObject(deadlineExceeded);
    expect(await world.everything()).toEqual(before);
  });

  it("jobQuery 는 시각을 읽지 않는다", async () => {
    const { t, addBook } = await setUp();
    const { exports: jobId } = await addBook();

    vi.setSystemTime(deadlineAt);
    expect(await t.query(jobProbe.read, { jobId, token })).toHaveProperty("ended", false);
  });
});

it("jobAction 에는 db 가 없고, 도중에 밀려난 작업의 단계는 아무것도 쓰지 않는다", async () => {
  const { t, addBook, everything } = await setUp();
  const { exports: jobId } = await addBook();

  expect(await t.action(jobProbe.act, { jobId, token })).toMatchObject({
    value: { hasDb: false, step: { ended: false } },
  });
  const [users] = await everything();
  expect(await t.action(jobProbe.act, { jobId, token, supersedeFirst: jobId })).toMatchObject({
    value: { step: ended },
  });
  expect((await everything())[0]).toEqual(users);
});

it("jobAction 이 단계의 「끝남」을 그대로 돌려주면 「끝남」이다", async () => {
  const { t, addBook } = await setUp();
  const { exports: jobId } = await addBook();

  expect(await t.action(jobProbe.passOn, { jobId, token, supersedeFirst: jobId })).toEqual(ended);
});

describe("getInJob", () => {
  const tables = ["chapters", "chapterVersions", "chapterBodies", "assets", "files"] as const;
  type Target = (typeof jobProbe.get)["_args"]["target"];

  it.each(tables)("그 작업의 프로젝트에 있는 %s 문서만 준다", async (table) => {
    const { t, addBook } = await setUp();
    const mine = await addBook();
    // 같은 작가의 다른 책이다. 소유자가 같아도 닿으면 안 된다.
    const other = await addBook();
    const get = async (jobId: JobId, id: string) =>
      await t.query(jobProbe.get, { jobId, token, target: { table, id } as Target });

    for (const jobId of [mine.exports, mine.imports]) {
      // biome-ignore lint/performance/noAwaitInLoops: 두 작업을 차례로 본다
      expect(await get(jobId, mine[table])).toEqual({ ended: false, value: mine[table] });
      await expect(get(jobId, other[table])).rejects.toMatchObject(notFound);
    }
    await t.run(async ({ db }) => await db.delete(table, other[table]));
    await expect(get(mine.exports, other[table])).rejects.toMatchObject(notFound);
  });

  it("프로젝트가 아직 없는 가져오기는 자기 원본에만 닿는다", async () => {
    const { t, addBook } = await setUp();
    const mine = await addBook();
    const other = await addBook();
    await t.run(async ({ db }) => {
      await db.patch("files", mine.files, { projectId: undefined });
      await db.patch("files", other.files, { projectId: undefined });
      await db.patch("imports", mine.imports, { projectId: undefined, fileId: mine.files });
    });
    const get = async (target: Target) =>
      await t.query(jobProbe.get, { jobId: mine.imports, token, target });

    expect(await get({ table: "files", id: mine.files })).toEqual({
      ended: false,
      value: mine.files,
    });
    await expect(get({ table: "files", id: other.files })).rejects.toMatchObject(notFound);
    await expect(get({ table: "chapters", id: mine.chapters })).rejects.toMatchObject(notFound);
  });
});

type Book = Awaited<ReturnType<typeof seedBook>>;

/**
 * 작업자가 부르는 함수마다 `jobId` 와 `token` 말고 더 필요한 인자. 함수를 새로 만들면 줄을 더한다.
 *
 * id 를 받는 함수는 받은 책의 문서로 모두 채운다. 책에 따라 달라지는 인자를 다른 책의 것으로 바꿔 불러 `getInJob` 을
 * 빠뜨린 함수를 잡는다.
 */
const extraArgs: Record<string, (book: Book) => Record<string, unknown>> = {
  "importJobs:getSource": () => ({}),
  "importJobs:recordHash": () => ({ sha256: "0".repeat(64) }),
  "importJobs:createProject": () => ({
    ...{ title: "책", language: "ko", metadata: { subjects: [], contributors: [] } },
  }),
  "importJobs:requestAssetUploads": () => ({ uploads: [] }),
  "importJobs:registerAssets": ({ files }) => ({ fileIds: [files] }),
  "importJobs:writeChapters": () => ({ first: 0, chapters: [] }),
  "importJobs:writeToc": () => ({ entries: [] }),
  "importJobs:finish": ({ assets }) => ({
    ...{ chapterCount: 1, coverAssetId: assets, warnings: [], omittedWarnings: 0 },
  }),
  "importJobs:fail": () => ({ error: "internal-error" }),
  "jobs:claim": () => ({}),
  "exportJob:readBook": () => ({}),
  "exportJob:readChapters": () => ({ from: 0 }),
  "exportJob:getAssetUrls": ({ assets }) => ({ assetIds: [assets] }),
  "exportJob:startValidation": () => ({ sha256: "해시" }),
  "exportJob:saveValidation": () => ({ issues: [], omittedIssues: 0 }),
  "exportJob:requestUpload": () => ({ byteSize: 1 }),
  "exportJob:finish": ({ files }) => ({ fileId: files }),
  "exportJob:fail": () => ({ error: "worker-failed" }),
};
/** 매트릭스가 다른 책의 id 를 정말로 넣는지 보려고 두는 줄. */
const probeArgs: typeof extraArgs = {
  "jobProbe:get": ({ files }) => ({ target: { table: "files", id: files } }),
};

describe("작업 함수의 거부 매트릭스", async () => {
  const deployed = (await backendFiles()).flatMap((file) =>
    publicFunctions(file).flatMap((name) => {
      const definition = file.module[name.split(":")[1] ?? ""];
      return isJobFunction(definition) ? [{ name, ...(definition as object) }] : [];
    }),
  );

  it("id 를 받는 줄은 책마다 인자가 다르다", async () => {
    const { addBook } = await setUp();
    const args = probeArgs["jobProbe:get"]!;

    expect(args(await addBook())).not.toEqual(args(await addBook()));
  });

  it("작업 함수가 모두 있다", () => {
    expect(new Set(Object.keys(extraArgs))).toEqual(new Set(deployed.map(({ name }) => name)));
  });

  it.each([...deployed, { name: "jobProbe:get", ...(probeGet as object) }])(
    "$name 은 다른 책의 id, 틀린 토큰, 지난 마감, 끝난 작업에 쓰지 않는다",
    async (definition) => {
      const { name } = definition;
      const { t, addBook, everything } = await setUp();
      const [mine, other] = [await addBook(), await addBook()];
      // 가져오기 함수는 내보내기의 작업으로 부를 수 없다.
      const isImport = name.startsWith("importJobs:");
      const jobId = isImport ? mine.imports : mine.exports;
      const argsOf = { ...extraArgs, ...probeArgs }[name]!;
      const isQuery = "isQuery" in definition;
      const call = async (given: string, extra = argsOf(mine)) => {
        const args = { ...extra, jobId, token: given };
        if (isQuery) {
          return await t.query(makeFunctionReference<"query">(name), args);
        }
        return await ("isAction" in definition
          ? t.action(makeFunctionReference<"action">(name), args)
          : t.mutation(makeFunctionReference<"mutation">(name), args));
      };
      const before = await everything();

      const foreign = Object.entries(argsOf(other)).filter(
        ([field, value]) => JSON.stringify(value) !== JSON.stringify(argsOf(mine)[field]),
      );
      await Promise.all(
        foreign.map(
          async ([field, value]) =>
            await expect(call(token, { ...argsOf(mine), [field]: value })).rejects.toMatchObject(
              notFound,
            ),
        ),
      );

      await expect(call("틀린 토큰")).rejects.toMatchObject(invalidToken);
      vi.setSystemTime(deadlineAt);
      const late: unknown = await call(token).catch((error: unknown) => error);
      // query 는 시각을 읽지 않는다.
      expect(late).toMatchObject(isQuery ? { ended: false } : deadlineExceeded);
      vi.setSystemTime(NOW);
      expect(await everything()).toEqual(before);

      await t.run(async ({ db }) => {
        await db.patch("exports", mine.exports, {
          progress: { status: "superseded", supplantedBy: mine.exports },
        });
        await db.patch("imports", mine.imports, {
          progress: { status: "failed", finishedAt: NOW, error: "internal-error" },
        });
      });
      const finished = await everything();
      expect(await call(token)).toEqual(ended);
      expect(await everything()).toEqual(finished);
    },
  );
});
