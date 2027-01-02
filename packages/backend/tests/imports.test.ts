// biome-ignore-all lint/performance/noAwaitInLoops: 작가와 작업자가 하는 일의 차례를 그대로 따라 한다

/** 가져오기를 가짜 브라우저와 가짜 작업자로 처음부터 끝까지 돌린다(docs/ARCHITECTURE.md §7). */

import {
  type BookTocEntry,
  type BookWarningCode,
  type EpubErrorCode,
  flattenToc,
  type ZipErrorCode,
} from "@epub/epub";
import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { FILE_QUOTA_BYTES } from "../convex/files.js";
import type { JobAnswer, JobId } from "../convex/jobAccess.js";
import type { ReportedError } from "../convex/lib/importErrors.js";
import type { ImportWarningCode } from "../convex/lib/importWarnings.js";
import { JOB_TIME_LIMIT_MS } from "../convex/lib/jobEnd.js";
import type schema from "../convex/schema.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { bytesOf, jpeg, png, woff2 } from "./sampleFiles.js";

const NOW = Date.UTC(2026, 11, 27);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MAX_SOURCE = 80_000_000;

const epub = bytesOf("PK 가짜 EPUB");
const hash = (digit: string) => digit.repeat(64);
const ended = { ended: true };
const sanitizedSvg = bytesOf('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="x"/>');

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const image = (src: string) => ({ type: "image", attrs: { src, alt: "" } });
const docOf = (...content: object[]) => JSON.stringify({ type: "doc", content });

interface Credentials {
  jobId: JobId;
  token: string;
}

const logs: string[] = [];
const logged = (event: string) =>
  logs.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("WORKER_URL", "https://worker.example");
  vi.stubEnv("WORKER_SECRET", "secret");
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

type World = Awaited<ReturnType<typeof setUp>>;

async function setUp() {
  const blob = memoryBlob();
  const authors = await twoAuthors({ "../convex/blobStore.ts": async () => blob.module });
  const { t, author } = authors;

  const requests: Credentials[] = [];
  vi.stubGlobal("fetch", async (_url: string, { body }: { body: string }) => {
    requests.push(JSON.parse(body));
    return new Response(null, { status: 202 });
  });

  /** 지금 할 때가 된 예약만 돌린다. */
  const settle = async () => {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  };

  const request = async (requestKey: string, byteSize = epub.length, as = author.as) =>
    await as.action(api.imports.requestUpload, { byteSize, requestKey });

  /** 올리고 시작해 작업자가 받는 것까지. */
  const start = async (requestKey = "파일", bytes = epub) => {
    const { importId, uploadUrl } = await request(requestKey, bytes.length);
    blob.upload(uploadUrl!, bytes);
    await author.as.action(api.imports.begin, { importId });
    await settle();
    const { jobId, token } = requests.at(-1)!;
    return { importId, credentials: { jobId, token } };
  };

  const view = async (importId: Id<"imports">) =>
    await author.as.query(api.imports.get, { importId });

  const rows = async <Table extends keyof typeof schema.tables>(table: Table) =>
    await t.run(async ({ db }) => await db.query(table).take(2000));

  /** 지운 것이 모두 사라질 만큼 시간을 보내며 정리 작업을 돌린다. */
  const cleanUp = async () => {
    for (let round = 0; round < 3; round += 1) {
      vi.advanceTimersByTime(2 * HOUR);
      await t.finishInProgressScheduledFunctions();
      await t.mutation(internal.cleanup.abandoned.run, {});
      await t.mutation(internal.cleanup.files.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      await t.mutation(internal.cleanup.purge.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
  };

  return { ...authors, blob, requests, settle, request, start, view, rows, cleanUp };
}

function unwrap<Value>(answer: JobAnswer<Value>): Value {
  if (answer.ended) {
    throw new Error("작업이 끝나 있다");
  }
  return answer.value;
}

const toc: BookTocEntry[] = [
  {
    title: "1부",
    children: [
      { title: "첫 화", chapter: 0, children: [] },
      { title: "2화", chapter: 1, children: [] },
    ],
  },
];

/** 작은 책을 가져오는 작업자의 단계. 차례대로 부른다. */
function worker({ t, blob }: World, credentials: Credentials) {
  const uploads = [
    { kind: "cover" as const, contentType: "image/png", byteSize: png.length, bytes: png },
    { kind: "image" as const, contentType: "image/jpeg", byteSize: jpeg.length, bytes: jpeg },
  ];
  const made: { urls: string[]; fileIds: Id<"files">[]; assetIds: Id<"assets">[] } = {
    ...{ urls: [], fileIds: [], assetIds: [] },
  };
  const steps = {
    claim: async () => await t.mutation(api.jobs.claim, credentials),
    getSource: async () => await t.action(api.importJob.getSource, credentials),
    recordHash: async () =>
      await t.mutation(api.importJob.recordHash, { ...credentials, sha256: hash("a") }),
    createProject: async () =>
      await t.mutation(api.importJob.createProject, {
        ...credentials,
        ...{ title: "가져온 책", language: "ko" },
        metadata: { author: "작가", subjects: ["무협"], contributors: [] },
      }),
    requestAssetUploads: async () => {
      const answers = unwrap(
        await t.action(api.importJob.requestAssetUploads, {
          ...credentials,
          uploads: uploads.map(({ bytes: _, ...upload }) => upload),
        }),
      );
      for (const answer of answers) {
        if ("error" in answer) {
          throw new Error(answer.error);
        }
        made.urls.push(answer.uploadUrl);
        made.fileIds.push(answer.fileId);
      }
    },
    registerAssets: async () => {
      for (const [index, url] of made.urls.entries()) {
        blob.upload(url, uploads[index]!.bytes);
      }
      const answers = unwrap(
        await t.action(api.importJob.registerAssets, { ...credentials, fileIds: made.fileIds }),
      );
      made.assetIds = answers.map((answer) => ("assetId" in answer ? answer.assetId : missing()));
    },
    writeChapters: async () =>
      await t.mutation(api.importJob.writeChapters, {
        ...credentials,
        first: 0,
        chapters: [
          { title: "1화", doc: docOf(paragraph("비밀 원고"), image(made.assetIds[1]!)) },
          { title: "2화", doc: docOf(image(made.assetIds[0]!)) },
        ],
      }),
    writeToc: async () =>
      await t.mutation(api.importJob.writeToc, { ...credentials, entries: flattenToc(toc) }),
    finish: async () =>
      await t.mutation(api.importJob.finish, {
        ...credentials,
        ...{ chapterCount: 2, coverAssetId: made.assetIds[0]!, omittedWarnings: 0 },
        warnings: [
          { code: "table-lowered", chapter: 1, path: [0, 2], count: 3 },
          { code: "language-unknown", count: 1 },
        ],
      }),
  };
  /** 처음부터 `last` 까지. `last` 가 없으면 끝까지 부른다. */
  const runUntil = async (last: keyof typeof steps = "finish") => {
    for (const [name, step] of Object.entries(steps)) {
      await step();
      if (name === last) {
        return;
      }
    }
  };
  return { steps, made, runUntil };
}
type Step = keyof ReturnType<typeof worker>["steps"];

const missing = (): never => {
  throw new Error("등록되지 않았다");
};

/** 프로젝트가 있고 챕터를 쓰기 직전인 가져오기. */
async function draft(world: World, key = "파일") {
  const { importId, credentials } = await world.start(key);
  const fake = worker(world, credentials);
  await fake.runUntil("registerAssets");
  const write = async (
    chapters: FunctionArgs<typeof api.importJob.writeChapters>["chapters"],
    first = 0,
  ) => await world.t.mutation(api.importJob.writeChapters, { ...credentials, first, chapters });
  const finish = async (
    given: Partial<FunctionArgs<typeof api.importJob.finish>> & { chapterCount: number },
  ) =>
    await world.t.mutation(api.importJob.finish, {
      ...credentials,
      ...{ warnings: [], omittedWarnings: 0 },
      ...given,
    });
  return { importId, credentials, ...fake, write, finish };
}

const codeOf = (code: string) => ({ data: { code } });

describe("처음부터 끝까지", () => {
  it("올리고 시작하고 드러낼 때까지 프로젝트는 보이지 않고, 드러내면 책이 온전하다", async () => {
    const world = await setUp();
    const { author, rows, start, view } = world;
    const { importId, credentials } = await start();
    const { steps, made } = worker(world, credentials);

    const statuses: string[] = [];
    const seen: unknown[] = [];
    const refusals: unknown[] = [];
    for (const step of Object.values(steps)) {
      const { progress } = await view(importId);
      statuses.push(progress.status);
      seen.push(
        Object.keys(progress),
        await author.as.query(api.projects.list, {}),
        await author.as.query(api.trash.list, {}),
      );
      for (const { _id: projectId } of await rows("projects")) {
        const reads = await Promise.allSettled([
          author.as.query(api.projects.get, { projectId }),
          author.as.query(api.chapters.list, { projectId }),
        ]);
        refusals.push(...reads.map((read) => read.status === "rejected" && read.reason.data));
      }
      await step();
    }
    expect(statuses).toEqual([
      ...["pending", "parsing", "parsing", "parsing"],
      ...["persisting", "persisting", "persisting", "persisting", "persisting"],
    ]);
    expect(seen).toEqual(statuses.flatMap(() => [["status"], [], []]));
    expect(refusals).toEqual(Array.from({ length: 10 }, () => ({ code: "not-found" })));

    const { progress } = await view(importId);
    if (progress.status !== "done") {
      throw new Error("끝나지 않았다");
    }
    const { projectId } = progress;
    const [cover, picture] = made.assetIds;
    const project = await author.as.query(api.projects.get, { projectId });
    expect(project).toMatchObject({
      ...{ title: "가져온 책", language: "ko", coverAssetId: cover },
      metadata: { author: "작가", subjects: ["무협"], contributors: [] },
    });
    const chapters = await author.as.query(api.chapters.list, { projectId });
    expect(chapters.map(({ title, isDraft }) => [title, isDraft])).toEqual([
      ["1화", false],
      ["2화", false],
    ]);
    expect(
      await author.as.query(api.chapters.getBody, { chapterId: chapters[0]!._id }),
    ).toMatchObject({ version: 1, doc: expect.stringContaining("비밀 원고") });
    const versions = await rows("chapterVersions");
    expect(versions.map((version) => version.source)).toEqual(["import", "import"]);

    // 현재 본문과 import 버전, 표지가 저마다 이미지를 붙든다.
    const refs = await rows("assetRefs");
    const holders = (assetId: Id<"assets"> | undefined) =>
      new Set(refs.filter((ref) => ref.assetId === assetId).map(({ holderId }) => holderId));
    expect(holders(picture)).toEqual(new Set([chapters[0]!._id, versions[0]!._id]));
    expect(holders(cover)).toEqual(new Set([chapters[1]!._id, versions[1]!._id, projectId]));

    const source = (await rows("assets")).find(({ kind }) => kind === "source-epub");
    const file = (await rows("files")).find(({ kind }) => kind === "source-epub");
    expect(source).toMatchObject({ projectId, fileId: file!._id });
    expect(await rows("projects")).toMatchObject([{ sourceAssetId: source!._id }]);
    expect(file).toMatchObject({ projectId, sha256: hash("a"), state: { kind: "stored" } });

    expect(await rows("tocs")).toMatchObject([
      {
        projectId,
        entries: [
          { depth: 0, title: "1부" },
          { depth: 1, title: "첫 화", chapterId: chapters[0]!._id },
          { depth: 1, chapterId: chapters[1]!._id },
        ],
      },
    ]);
  });

  it("드러낸 책은 한 달이 지나도 파일과 원본이 남고, 영구 삭제하면 모두 사라진다", async () => {
    const world = await setUp();
    const { author, blob, cleanUp, rows, start, t, view } = world;
    const { importId, credentials } = await start();
    await worker(world, credentials).runUntil();

    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.cleanup.orphans.run, {});
    await cleanUp();
    expect((await view(importId)).progress.status).toBe("done");
    expect(blob.files.size).toBe(3);

    const [project] = await author.as.query(api.projects.list, {});
    await author.as.mutation(api.trash.move, { projectId: project!._id });
    await author.as.mutation(api.trash.purgeNow, { projectId: project!._id });
    await cleanUp();
    for (const table of ["projects", "files", "assets", "chapters", "tocs", "imports"] as const) {
      expect(await rows(table), table).toEqual([]);
    }
    expect(blob.files.size).toBe(0);
  });

  it("작업자가 답을 잃고 단계를 되풀이해도 결과가 같다", async () => {
    const world = await setUp();
    const { importId, credentials } = await world.start();
    const { steps, made } = worker(world, credentials);
    for (const step of [steps.claim, steps.getSource, steps.recordHash, steps.createProject]) {
      await step();
    }
    await steps.getSource();
    await steps.recordHash();
    await steps.createProject();
    await steps.requestAssetUploads();
    await steps.registerAssets();
    const again = await world.t.action(api.importJob.registerAssets, {
      ...credentials,
      fileIds: made.fileIds,
    });
    expect(unwrap(again)).toEqual(made.assetIds.map((assetId) => ({ assetId })));
    await steps.writeChapters();
    await steps.writeChapters();
    await steps.writeToc();
    await steps.writeToc();
    await steps.finish();

    expect(await steps.finish()).toEqual(ended);
    expect(await steps.claim()).toEqual(ended);
    expect(logged("job.ended")).toEqual([
      {
        ...{ event: "job.ended", kind: "import", jobId: importId, result: "done" },
        ...{ projectId: expect.any(String), userId: world.author.id, ms: expect.any(Number) },
      },
    ]);
    expect(logged("import.warnings_by_code")).toHaveLength(1);
    const { progress } = await world.view(importId);
    expect(progress.status).toBe("done");
    const counts = await Promise.all(
      (["projects", "chapters", "chapterVersions", "chapterBodies", "tocs"] as const).map(
        async (table) => (await world.rows(table)).length,
      ),
    );
    expect(counts).toEqual([1, 2, 2, 2, 1]);
    // 가져온 책은 「기본」의 모양으로 내보낸다.
    expect((await world.rows("projects"))[0]).not.toHaveProperty("style");
  });
});

it("작업자는 마감까지 듣는 원본의 주소와, 등록할 때의 ETag 와 크기를 받는다", async () => {
  const { blob, start, t } = await setUp();
  const { credentials } = await start();

  const { url, ...source } = unwrap(await t.action(api.importJob.getSource, credentials));
  const [file] = blob.files.values();
  expect(source).toEqual({ byteSize: epub.length, etag: file!.etag });
  vi.setSystemTime(NOW + JOB_TIME_LIMIT_MS - 1000);
  expect(blob.download(url)).toEqual(epub);
  vi.setSystemTime(NOW + JOB_TIME_LIMIT_MS + 1000);
  expect(() => blob.download(url)).toThrow();
});

describe("올리기 주소", () => {
  it("같은 요청 키는 동시에 불러도 가져오기 하나이고, 기다리는 동안에는 주소를 새로 준다", async () => {
    const { author, blob, request, rows, view } = await setUp();
    const [first, second] = await Promise.all([request("파일"), request("파일")]);

    expect(second.importId).toBe(first.importId);
    expect(await rows("imports")).toHaveLength(1);
    expect(await rows("files")).toHaveLength(1);

    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(() => blob.upload(first.uploadUrl!, epub)).toThrow();
    const again = await request("파일");
    expect(again.importId).toBe(first.importId);
    blob.upload(again.uploadUrl!, epub);

    await author.as.action(api.imports.begin, { importId: first.importId });
    expect(await request("파일")).toEqual({ importId: first.importId, uploadUrl: null });
    expect((await view(first.importId)).progress.status).toBe("pending");
  });

  it("다른 작가의 같은 요청 키와는 섞이지 않는다", async () => {
    const { request, stranger } = await setUp();

    const mine = await request("파일");
    expect((await request("파일", epub.length, stranger.as)).importId).not.toBe(mine.importId);
  });

  it.each(["", "가".repeat(101)])("요청 키 %j 은 거절한다", async (requestKey) => {
    const { request } = await setUp();
    await expect(request(requestKey)).rejects.toMatchObject(codeOf("invalid-request-key"));
  });

  it("80 MB 까지 받는다", async () => {
    const { request, rows } = await setUp();

    await request("상한", MAX_SOURCE);
    await expect(request("넘음", MAX_SOURCE + 1)).rejects.toMatchObject(codeOf("file-too-large"));
    await expect(request("없음", 0)).rejects.toMatchObject(codeOf("invalid-file-size"));
    expect(await rows("imports")).toHaveLength(1);
  });

  it("동시에 3개까지 하고, 하나가 끝나면 다시 할 수 있다", async () => {
    const { author, request, rows } = await setUp();
    const { importId } = await request("1");
    await request("2");
    await request("3");

    await expect(request("4")).rejects.toMatchObject(codeOf("import-limit-reached"));
    expect(await rows("files")).toHaveLength(3);
    // 이미 있는 가져오기는 한도가 차도 이어서 할 수 있다.
    expect((await request("1")).importId).toBe(importId);

    await author.as.mutation(api.imports.cancel, { importId });
    await request("4");
  });

  it("활성 프로젝트와 진행 중인 가져오기를 더해 20개까지다", async () => {
    const { author, request } = await setUp();
    const create = async () =>
      await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
    for (let count = 0; count < 19; count += 1) {
      await create();
    }

    await request("20번째");
    await expect(request("21번째")).rejects.toMatchObject(codeOf("project-limit-reached"));
    await expect(create()).rejects.toMatchObject(codeOf("project-limit-reached"));
  });

  it("20번째 책도 드러난다", async () => {
    const world = await setUp();
    const { author, start, view } = world;
    for (let count = 0; count < 19; count += 1) {
      await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
    }
    const { importId, credentials } = await start();
    await worker(world, credentials).runUntil();

    expect((await view(importId)).progress.status).toBe("done");
    expect(await author.as.query(api.projects.list, {})).toHaveLength(20);
  });

  it("5 GB 까지다", async () => {
    const { t, author, request } = await setUp();
    await t.run(
      async ({ db }) =>
        await db.insert("ownerUsage", {
          ownerId: author.id,
          fileBytes: FILE_QUOTA_BYTES - MAX_SOURCE,
        }),
    );

    await request("꼭 맞음", MAX_SOURCE);
    await expect(request("1바이트 넘음", 1)).rejects.toMatchObject(codeOf("file-quota-exceeded"));
  });
});

describe("시작과 취소", () => {
  it("파일이 아직 없으면 다시 올릴 수 있고, 동시에 두 번 시작해도 작업자는 한 번 불린다", async () => {
    const { author, blob, request, requests, settle, view } = await setUp();
    const { importId, uploadUrl } = await request("파일");
    const begin = async () => await author.as.action(api.imports.begin, { importId });

    await expect(begin()).rejects.toMatchObject(codeOf("file-not-uploaded"));
    expect((await view(importId)).progress).toEqual({ status: "awaiting-upload" });

    blob.upload(uploadUrl!, epub);
    expect(await Promise.all([begin(), begin()])).toEqual(["pending", "pending"]);
    await settle();
    expect(await begin()).toBe("pending");
    expect(requests).toHaveLength(1);
  });

  it("Blob 이 답하지 않으면 아무것도 바꾸지 않고, 다시 부르면 이어서 끝난다", async () => {
    const { author, blob, request, view } = await setUp();
    blob.outage.isDown = true;
    await expect(request("파일")).rejects.toThrow();
    blob.outage.isDown = false;
    const { importId, uploadUrl } = await request("파일");
    blob.upload(uploadUrl!, epub);

    blob.outage.isDown = true;
    await expect(author.as.action(api.imports.begin, { importId })).rejects.toThrow();
    expect((await view(importId)).progress).toEqual({ status: "awaiting-upload" });
    blob.outage.isDown = false;
    expect(await author.as.action(api.imports.begin, { importId })).toBe("pending");
  });

  it("빈 파일이면 이유를 남기고 지운다", async () => {
    const { author, blob, cleanUp, request, requests, rows, view } = await setUp();
    const { importId, uploadUrl } = await request("파일");
    blob.upload(uploadUrl!, new Uint8Array(0));

    expect(await author.as.action(api.imports.begin, { importId })).toBe("failed");
    await cleanUp();
    expect((await view(importId)).progress).toMatchObject({
      status: "failed",
      error: "file-empty",
    });
    expect(logged("job.ended")).toMatchObject([
      { kind: "import", jobId: importId, result: "failed", error: "file-empty" },
    ]);
    expect(await rows("files")).toEqual([]);
    expect(blob.files.size).toBe(0);
    expect(requests).toEqual([]);
  });

  it("취소하면 이유와 함께 끝나고, 늦게 올라온 파일도 사라진다", async () => {
    const { author, blob, cleanUp, request, rows, view } = await setUp();
    const { importId, uploadUrl } = await request("파일");

    expect(await author.as.mutation(api.imports.cancel, { importId })).toBe("failed");
    blob.upload(uploadUrl!, epub);
    expect(await author.as.action(api.imports.begin, { importId })).toBe("failed");
    await cleanUp();

    expect((await view(importId)).progress).toMatchObject({
      ...{ status: "failed", error: "upload-not-finished" },
    });
    expect(logged("job.ended")).toMatchObject([
      { kind: "import", jobId: importId, result: "failed", error: "upload-not-finished" },
    ]);
    expect(await rows("files")).toEqual([]);
    expect(blob.files.size).toBe(0);
    expect(await rows("ownerUsage")).toMatchObject([{ fileBytes: 0 }]);
  });

  it("이미 시작한 가져오기는 취소되지 않는다", async () => {
    const { author, start, view } = await setUp();
    const { importId } = await start();

    expect(await author.as.mutation(api.imports.cancel, { importId })).toBe("pending");
    expect((await view(importId)).progress).toEqual({ status: "pending" });
  });
});

describe("다시 찾기", () => {
  type Progress = Doc<"imports">["progress"];

  /** 적은 순서대로 가져오기를 만든다. 끝난 것에는 제목이 `책 {번호}` 인 활성 프로젝트가 있다. */
  const seed = async (
    { t }: Pick<World, "t">,
    ownerId: Id<"users">,
    progresses: readonly Progress[],
  ) =>
    await t.run(async ({ db }) => {
      const made: { importId: Id<"imports">; projectId?: Id<"projects"> }[] = [];
      for (const [index, progress] of progresses.entries()) {
        const project = progress.status === "done" && {
          projectId: await db.insert("projects", {
            ...{ ownerId, title: `책 ${index}`, language: "ko", lifecycle: { state: "active" } },
            metadata: { subjects: [], contributors: [] },
          }),
        };
        const importId = await db.insert("imports", {
          ...{ ownerId, requestKey: `${index}`, progress, ...project },
          warnings: [{ code: "table-lowered", message: "표를 문단으로 풀었습니다" }],
          omittedWarnings: index,
        });
        made.push({ importId, ...project });
      }
      return made;
    });
  const six = <Item>(item: Item) => Array.from({ length: 6 }, () => item);
  const done = { status: "done", finishedAt: NOW } as const;
  const failed = { status: "failed", finishedAt: NOW, error: "not-epub" } as const;
  const running = [
    { status: "awaiting-upload" },
    { status: "parsing", tokenHash: hash("f"), deadlineAt: 987_654_321 },
    { status: "persisting", tokenHash: hash("f"), deadlineAt: 987_654_321 },
  ] as const;

  it("진행 중인 것 모두와 끝난 것, 실패한 것을 최근 다섯 건씩, 최근 것부터 준다", async () => {
    const world = await setUp();
    const { t, author, stranger } = world;
    await seed(world, stranger.id, [...running, done, failed]);
    const [original] = await seed(world, stranger.id, [done]);
    const duplicate: Progress = {
      status: "duplicate",
      finishedAt: NOW,
      duplicateOf: original!.importId,
    };
    // 진행 중인 것이 가장 오래되었어도 빠지지 않는다.
    const made = await seed(world, author.id, [
      ...running,
      ...six(done),
      ...six(failed),
      duplicate,
    ]);
    const list = async () => await author.as.query(api.imports.list, {});

    const all = await list();
    expect(all).toEqual([
      ...[14, 13, 12, 11, 10].map((index) => ({ importId: made[index]!.importId, ...failed })),
      ...[8, 7, 6, 5, 4].map((index) => ({
        ...{ ...made[index]!, ...done, title: `책 ${index}` },
        warningCount: index + 1,
      })),
      { importId: made[2]!.importId, status: "persisting" },
      { importId: made[1]!.importId, status: "parsing" },
      { importId: made[0]!.importId, status: "awaiting-upload" },
    ]);
    const sent = JSON.stringify(all);
    expect(sent).not.toContain(hash("f"));
    expect(sent).not.toContain("987654321");

    await author.as.mutation(api.trash.move, { projectId: made[6]!.projectId! });
    const left = await list();
    expect(left).toEqual(all.filter(({ importId }) => importId !== made[6]!.importId));
    expect(left.filter(({ status }) => status === "done")).toHaveLength(4);
    expect(
      await t.run(async ({ db }) => await db.get("imports", made[6]!.importId)),
    ).not.toBeNull();
  });

  it("시간이 지나도 답이 같다", async () => {
    const world = await setUp();
    const { author } = world;
    await seed(world, author.id, [...running, done, failed]);
    const before = await author.as.query(api.imports.list, {});

    vi.setSystemTime(NOW + 365 * DAY);

    expect(await author.as.query(api.imports.list, {})).toEqual(before);
  });

  it("경고가 가득 찬 행만 있어도 한 트랜잭션의 읽기 한도에 든다", async () => {
    const world = await setUp();
    const { t, author } = world;
    const made = await seed(world, author.id, [...running, ...six(done), ...six(failed)]);
    // 경고의 글이 모두 상한이면 행 하나가 1 MiB 에 가깝다.
    const warnings = Array.from({ length: 500 }, () => ({
      ...{ code: "table-lowered", message: "가".repeat(500), location: "0".repeat(150) },
    }));
    for (const { importId } of made) {
      await t.run(async ({ db }) => await db.patch("imports", importId, { warnings }));
    }

    const listed = await author.as.run(
      async (ctx) =>
        await ctx.runQuery(
          api.imports.list,
          {},
          { transactionLimits: { bytesRead: 16 * 1024 * 1024 } },
        ),
    );

    expect(listed).toHaveLength(13);
  });

  it("imports.ofProject 는 책을 만든 가져오기를 주고, 새로 만든 책에는 null 이다", async () => {
    const world = await setUp();
    const { author, start } = world;
    const { importId, credentials } = await start();
    await worker(world, credentials).runUntil();
    const [imported] = await author.as.query(api.projects.list, {});
    const created = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
    const ofProject = async (projectId: Id<"projects">) =>
      await author.as.query(api.imports.ofProject, { projectId });

    expect(await ofProject(imported!._id)).toBe(importId);
    expect(await ofProject(created)).toBeNull();
    expect(await author.as.query(api.imports.list, {})).toMatchObject([
      { importId, status: "done", projectId: imported!._id, title: imported!.title },
    ]);
  });
});

describe("같은 파일", () => {
  it("동시에 두 번 올리면 하나만 남고 뒤의 것이 duplicate 다", async () => {
    const world = await setUp();
    const { rows, start, t, view } = world;
    const jobs = [await start("1"), await start("2")];
    const record = async ({ credentials }: (typeof jobs)[number]) => {
      await t.mutation(api.jobs.claim, credentials);
      return await t.mutation(api.importJob.recordHash, { ...credentials, sha256: hash("b") });
    };

    const answers = await Promise.all(jobs.map(record));
    expect(answers.filter(({ ended: isEnded }) => isEnded)).toHaveLength(1);
    const loser = jobs[answers.findIndex(({ ended: isEnded }) => isEnded)]!;
    const winner = jobs.find((job) => job !== loser)!;
    expect(await view(loser.importId)).toMatchObject({
      progress: { status: "duplicate", duplicateOf: winner.importId },
    });
    expect((await view(winner.importId)).progress).toEqual({ status: "parsing" });
    expect(logged("job.ended")).toMatchObject([
      { kind: "import", jobId: loser.importId, result: "duplicate" },
    ]);
    // 접힌 가져오기의 작업자는 더 쓸 수 없다.
    expect(await worker(world, loser.credentials).steps.createProject()).toEqual(ended);

    const fileOf = async ({ importId }: (typeof jobs)[number]) =>
      (await rows("imports")).find(({ _id }) => _id === importId)?.fileId;
    expect(await fileOf(loser)).toBeUndefined();
    const states = (await rows("files")).map(({ _id, state }) => [_id, state.kind]);
    expect(states).toHaveLength(2);
    expect(states).toContainEqual([await fileOf(winner), "stored"]);
    expect(states).toContainEqual([expect.anything(), "deleting"]);
  });

  it("내용을 쓴 뒤에는 해시를 바꿔 접을 수 없다", async () => {
    const world = await setUp();
    const { rows, start, t, view } = world;
    const [writing, other] = [await start("1"), await start("2")];
    await worker(world, writing.credentials).runUntil("createProject");
    await t.mutation(api.jobs.claim, other.credentials);
    await t.mutation(api.importJob.recordHash, { ...other.credentials, sha256: hash("b") });

    await expect(
      t.mutation(api.importJob.recordHash, { ...writing.credentials, sha256: hash("b") }),
    ).rejects.toMatchObject({ data: { code: "wrong-import-step" } });
    expect((await view(writing.importId)).progress).toEqual({ status: "persisting" });
    expect(await rows("projects")).toHaveLength(1);
  });

  it("끝나거나 실패한 뒤에는 다시 가져올 수 있다", async () => {
    const world = await setUp();
    const { author, start, t, view } = world;
    const failed = await start("1");
    await worker(world, failed.credentials).runUntil("recordHash");
    await t.mutation(api.importJob.fail, { ...failed.credentials, error: "internal-error" });

    for (const key of ["2", "3"]) {
      const { importId, credentials } = await start(key);
      await worker(world, credentials).runUntil();
      expect((await view(importId)).progress.status).toBe("done");
    }
    expect(await author.as.query(api.projects.list, {})).toHaveLength(2);
  });

  it("다른 작가의 같은 파일은 막지 않는다", async () => {
    const { t, start, stranger } = await setUp();
    const { credentials } = await start();
    await t.run(
      async ({ db }) =>
        await db.insert("imports", {
          ...{ ownerId: stranger.id, requestKey: "x", sha256: hash("a") },
          progress: { status: "parsing", deadlineAt: NOW + DAY },
          ...{ warnings: [], omittedWarnings: 0 },
        }),
    );
    await t.mutation(api.jobs.claim, credentials);

    expect(
      await t.mutation(api.importJob.recordHash, { ...credentials, sha256: hash("a") }),
    ).toEqual({ ended: false, value: null });
  });
});

describe("실패", () => {
  const stages: readonly (Step | "시작")[] = [
    "시작",
    "claim",
    "getSource",
    "recordHash",
    "createProject",
    "requestAssetUploads",
    "registerAssets",
    "writeChapters",
    "writeToc",
  ];
  const ways: Record<
    string,
    { error: string; end: (world: World, credentials: Credentials) => Promise<unknown> }
  > = {
    "작업자가 알리면": {
      error: "drm-protected",
      end: async ({ t }, credentials) =>
        await t.mutation(api.importJob.fail, { ...credentials, error: "drm-protected" }),
    },
    "마감을 넘기면": {
      error: "deadline-exceeded",
      end: async ({ t }) => {
        vi.advanceTimersByTime(JOB_TIME_LIMIT_MS);
        await t.finishInProgressScheduledFunctions();
      },
    },
  };

  it.each(
    stages.flatMap((stage) => Object.entries(ways).map(([way, how]) => ({ stage, way, ...how }))),
  )("$stage 뒤에 $way 이유만 남고 프로젝트와 파일이 사라진다", async ({ stage, error, end }) => {
    const world = await setUp();
    const { author, blob, cleanUp, rows, start, view } = world;
    const { importId, credentials } = await start();
    const { made, runUntil, steps } = worker(world, credentials);
    if (stage !== "시작") {
      await runUntil(stage);
    }

    await end(world, credentials);
    expect((await view(importId)).progress).toEqual({
      ...{ status: "failed", finishedAt: expect.any(Number), error },
    });
    expect(await steps.claim()).toEqual(ended);
    // 받아 둔 주소로 늦게 올린 파일도 남으면 안 된다.
    if (stage === "requestAssetUploads" && error === "drm-protected") {
      for (const url of made.urls) {
        blob.upload(url, png.slice(0, 40));
      }
    }

    await cleanUp();
    for (const table of [
      ...([
        "projects",
        "projectRevisions",
        "chapters",
        "chapterVersions",
        "chapterBodies",
      ] as const),
      ...(["assets", "assetRefs", "tocs", "files"] as const),
    ]) {
      expect(await rows(table), table).toEqual([]);
    }
    expect(blob.files.size).toBe(0);
    expect(await rows("ownerUsage")).toMatchObject([{ fileBytes: 0 }]);
    expect((await view(importId)).progress).toMatchObject({ status: "failed", error });
    expect(logged("job.ended")).toMatchObject([
      { kind: "import", jobId: importId, userId: author.id, result: "failed", error },
    ]);
    expect(await author.as.query(api.projects.list, {})).toEqual([]);
  });

  it("정해진 이유 말고는 받지 않고, 글이 로그에 남지 않는다", async () => {
    const { start, t, view } = await setUp();
    const { importId, credentials } = await start();

    const error = "OEBPS/비밀 원고.xhtml" as ReportedError;
    const thrown: unknown = await t
      .mutation(api.importJob.fail, { ...credentials, error })
      .catch((reason: unknown) => reason);
    expect(thrown).toMatchObject(codeOf("invalid-job-arguments"));
    expect(`${String(thrown)}${logs.join("\n")}`).not.toContain("비밀");
    expect((await view(importId)).progress.status).toBe("pending");
  });

  it("앞 단계를 건너뛰면 아무것도 쓰지 않는다", async () => {
    const world = await setUp();
    const { rows, start, t } = world;
    const { credentials } = await start();
    const { steps } = worker(world, credentials);
    const wrongStep = codeOf("wrong-import-step");

    await steps.claim();
    await expect(steps.createProject()).rejects.toMatchObject(wrongStep);
    await expect(steps.requestAssetUploads()).rejects.toMatchObject(wrongStep);
    await expect(steps.writeToc()).rejects.toMatchObject(wrongStep);
    await expect(
      t.mutation(api.importJob.writeChapters, { ...credentials, first: 0, chapters: [] }),
    ).rejects.toMatchObject(wrongStep);
    expect(await rows("projects")).toEqual([]);
    expect(await rows("files")).toHaveLength(1);
  });

  it("내보내기의 토큰으로는 부를 수 없다", async () => {
    const { t, author, start } = await setUp();
    const { credentials } = await start();
    const { exports: jobId } = await seedBook(t, author.id);
    const [mine] = await t.run(async ({ db }) => await db.query("imports").take(1));
    await t.run(
      async ({ db }) =>
        await db.patch("exports", jobId, {
          progress: mine!.progress as Extract<Doc<"exports">["progress"], { status: "pending" }>,
        }),
    );

    await expect(
      t.mutation(api.importJob.fail, {
        ...{ jobId, token: credentials.token, error: "internal-error" },
      }),
    ).rejects.toMatchObject(codeOf("not-found"));
  });
});

describe("작업자가 보낸 에셋", () => {
  const register = async (world: World, credentials: Credentials, uploads: Upload[]) => {
    const { blob, t } = world;
    const answers = unwrap(
      await t.action(api.importJob.requestAssetUploads, {
        ...credentials,
        uploads: uploads.map(({ kind, contentType, bytes, byteSize = bytes.length }) => ({
          ...{ kind, contentType, byteSize },
        })),
      }),
    );
    const fileIds = answers.map((answer, index) => {
      if ("error" in answer) {
        return missing();
      }
      blob.upload(answer.uploadUrl, uploads[index]!.bytes);
      return answer.fileId;
    });
    return unwrap(await t.action(api.importJob.registerAssets, { ...credentials, fileIds }));
  };
  interface Upload {
    kind: "cover" | "font" | "image";
    contentType: string;
    bytes: Uint8Array;
    byteSize?: number;
  }

  it("바이트가 말한 형식이 아니면 그 파일만 거절하고 지운다", async () => {
    const world = await setUp();
    const { credentials } = await draft(world);

    const answers = await register(world, credentials, [
      { kind: "image", contentType: "image/png", bytes: jpeg },
      { kind: "image", contentType: "image/svg+xml", bytes: png },
      { kind: "image", contentType: "image/svg+xml", bytes: bytesOf("<svg onload='x()'/>") },
      { kind: "font", contentType: "font/woff2", bytes: png },
      { kind: "image", contentType: "image/svg+xml", bytes: sanitizedSvg },
      { kind: "font", contentType: "font/woff2", bytes: woff2 },
    ]);

    const mismatch = { error: "file-type-mismatch" };
    const stored = { assetId: expect.any(String) };
    expect(answers).toEqual([mismatch, mismatch, mismatch, mismatch, stored, stored]);
  });

  it("거절한 파일을 다시 등록하면 이미 지운 파일이라고 답한다", async () => {
    const world = await setUp();
    const { credentials } = await draft(world);
    await register(world, credentials, [{ kind: "image", contentType: "image/png", bytes: jpeg }]);

    const rejected = (await world.rows("files")).find(({ state }) => state.kind === "deleting");
    const again = await world.t.action(api.importJob.registerAssets, {
      ...credentials,
      fileIds: [rejected!._id],
    });
    expect(unwrap(again)).toEqual([{ error: "file-not-reserved" }]);
  });

  it("사용량에는 말한 크기가 아니라 Blob 이 답한 크기를 센다", async () => {
    const world = await setUp();
    const { credentials } = await draft(world);
    const [before] = await world.rows("ownerUsage");

    await register(world, credentials, [
      { kind: "image", contentType: "image/png", bytes: png, byteSize: 9_000_000 },
    ]);
    expect(await world.rows("ownerUsage")).toMatchObject([
      { fileBytes: before!.fileBytes + png.length },
    ]);
  });

  it("상한을 넘거나 받지 않는 형식인 파일만 빼고 나머지의 주소를 준다", async () => {
    const world = await setUp();
    const { credentials } = await draft(world);

    const answers = await world.t.action(api.importJob.requestAssetUploads, {
      ...credentials,
      uploads: [
        { kind: "image", contentType: "image/png", byteSize: 10_000_000 },
        { kind: "image", contentType: "image/png", byteSize: 10_000_001 },
        { kind: "image", contentType: "image/bmp", byteSize: 1 },
        { kind: "cover", contentType: "image/svg+xml", byteSize: 1 },
        { kind: "image", contentType: "image/png", byteSize: 0 },
        { kind: "font", contentType: "font/woff2", byteSize: 2_000_000 },
      ],
    });
    const url = { fileId: expect.any(String), uploadUrl: expect.stringContaining("https://") };
    expect(unwrap(answers)).toEqual([
      url,
      { error: "file-too-large" },
      { error: "file-type-not-allowed" },
      { error: "file-type-not-allowed" },
      { error: "file-empty" },
      url,
    ]);
  });

  it("작가의 저장 한도를 넘으면 아무것도 예약하지 않는다", async () => {
    const world = await setUp();
    const { credentials } = await draft(world);
    await world.t.run(async ({ db }) => {
      const usage = await db.query("ownerUsage").unique();
      await db.patch("ownerUsage", usage!._id, { fileBytes: FILE_QUOTA_BYTES });
    });

    await expect(
      world.t.action(api.importJob.requestAssetUploads, {
        ...credentials,
        uploads: [{ kind: "image", contentType: "image/png", byteSize: 1 }],
      }),
    ).rejects.toMatchObject(codeOf("file-quota-exceeded"));
  });
});

describe("작업자가 보낸 본문", () => {
  it("모양 검사와 참조 검사를 다시 지나고, 하나라도 걸리면 묶음을 쓰지 않는다", async () => {
    const world = await setUp();
    const { author, rows, t } = world;
    const { made, write } = await draft(world);
    const other = await seedBook(t, author.id);
    const font = await t.run(async ({ db }) => {
      const { _id: _, _creationTime: __, ...asset } = (await db.get(made.assetIds[1]!))!;
      return await db.insert("assets", { ...asset, kind: "font" });
    });
    const good = { title: "1화", doc: docOf(paragraph("글")) };
    const before = await rows("chapters");

    const bad: [string, string][] = [
      ["invalid-json", "{"],
      ["unknown-node", docOf({ type: "script" })],
      ["image-not-found", docOf(image("OEBPS/비밀.png"))],
      ["image-not-found", docOf(image(other.assets))],
      ["image-not-found", docOf(image(font))],
    ];
    for (const [code, doc] of bad) {
      const error: unknown = await write([good, { title: "2화", doc }], 5).catch(
        (reason: unknown) => reason,
      );
      expect(error).toMatchObject({ data: { code, chapter: 6 } });
      expect(`${String(error)}${logs.join("\n")}`).not.toContain("비밀");
    }
    expect(await rows("chapters")).toEqual(before);
  });

  it("저장하는 것은 검사를 통과한 문서다", async () => {
    const world = await setUp();
    const { rows } = world;
    const { write } = await draft(world);

    await write([
      { title: "1화", doc: `{"__proto__":{"x":1},"type":"doc","content":[{"type":"paragraph"}]}` },
    ]);
    expect((await rows("chapterBodies")).map(({ doc }) => JSON.parse(doc))).toEqual([
      { type: "doc", content: [{ type: "paragraph" }] },
    ]);
  });

  it("한 번에 100챕터, 2 MB, 이미지 500장까지 쓴다", async () => {
    const world = await setUp();
    const { rows, t } = world;
    const { write, made } = await draft(world);
    const images = await t.run(async ({ db }) => {
      const { _id: _, _creationTime: __, ...asset } = (await db.get(made.assetIds[1]!))!;
      const ids: string[] = [];
      for (let count = 0; count < 251; count += 1) {
        ids.push(await db.insert("assets", asset));
      }
      return ids;
    });
    const tooLarge = codeOf("chapter-batch-too-large");
    const chapterOf = (doc: string) => ({ title: "화", doc });
    const text = docOf(paragraph("글"));
    const withImages = (count: number) => chapterOf(docOf(...images.slice(0, count).map(image)));
    // 묶음의 크기만 본다. 본문마다의 상한은 모양 검사가 본다.
    const million = (extra: number) => {
      const empty = docOf(paragraph("")).length;
      return chapterOf(docOf(paragraph("a".repeat(200_000))) + " ".repeat(800_000 - empty + extra));
    };

    await expect(write(Array.from({ length: 101 }, () => chapterOf(text)))).rejects.toMatchObject(
      tooLarge,
    );
    await expect(write([million(0), million(1)])).rejects.toMatchObject(tooLarge);
    await expect(write([withImages(250), withImages(251)])).rejects.toMatchObject(tooLarge);
    expect(await rows("chapters")).toEqual([]);

    await write(Array.from({ length: 100 }, () => chapterOf(text)));
    await write([withImages(250), withImages(250)], 100);
    await write([million(0), million(0)], 102);
    expect(await rows("chapters")).toHaveLength(104);
  });

  it("목록이 보여 줄 수 있는 8 192번째 챕터까지만 쓴다", async () => {
    const world = await setUp();
    const { write } = await draft(world);
    const chapter = { title: "", doc: docOf(paragraph("끝")) };

    await write([chapter], 8191);
    await expect(write([chapter], 8192)).rejects.toMatchObject(codeOf("too-many-chapters"));
    await expect(write([chapter], -1)).rejects.toMatchObject(codeOf("invalid-job-arguments"));
  });

  it("챕터가 빠졌으면 드러내지 않는다", async () => {
    const world = await setUp();
    const { finish, importId, write } = await draft(world);
    await write([{ title: "1화", doc: docOf(paragraph("글")) }]);

    await expect(finish({ chapterCount: 2 })).rejects.toMatchObject(codeOf("wrong-import-step"));
    expect((await world.view(importId)).progress.status).toBe("persisting");
  });
});

describe("표지", () => {
  it("cover 로 올린 에셋만 받는다", async () => {
    const world = await setUp();
    const { finish, made, steps } = await draft(world);
    await steps.writeChapters();

    await expect(
      finish({ chapterCount: 2, coverAssetId: made.assetIds[1]! }),
    ).rejects.toMatchObject(codeOf("invalid-cover"));
  });

  it("없어도 된다", async () => {
    const world = await setUp();
    const { finish, steps } = await draft(world);
    await steps.writeChapters();
    await finish({ chapterCount: 2 });

    const [project] = await world.author.as.query(api.projects.list, {});
    expect(project).not.toHaveProperty("coverAssetId");
  });
});

describe("경고", () => {
  it("코드로 만든 문구와 챕터, 자리를 남긴다", async () => {
    const world = await setUp();
    const { importId, credentials } = await world.start();
    await worker(world, credentials).runUntil();

    const { warnings, omittedWarnings } = await world.view(importId);
    const chapters = await world.rows("chapters");
    expect(warnings).toEqual([
      {
        code: "table-lowered",
        message: "표를 문단으로 풀었습니다 (3번)",
        chapterId: chapters[1]!._id,
        location: "0.2",
      },
      { code: "language-unknown", message: "책의 언어를 알 수 없습니다" },
    ]);
    expect(omittedWarnings).toBe(0);
  });

  it("500개까지 남기고 나머지는 센다", async () => {
    const world = await setUp();
    const { finish, importId, steps, write } = await draft(world);
    await steps.writeChapters();
    await write([{ title: "가".repeat(301), doc: docOf(paragraph("글")) }], 2);
    const warnings = Array.from({ length: 500 }, () => ({
      ...{ code: "table-lowered" as const, chapter: 0, count: 1 },
    }));

    await finish({ chapterCount: 3, warnings, omittedWarnings: 7 });
    const seen = await world.view(importId);
    expect(seen.warnings).toHaveLength(500);
    expect(seen.omittedWarnings).toBe(8);
    // 행에 남지 못한 것까지 센다.
    expect(logged("import.warnings_by_code")).toEqual([
      {
        ...{ event: "import.warnings_by_code", jobId: importId, omitted: 7 },
        byCode: { "chapter-title-shortened": 1, "table-lowered": 500 },
      },
    ]);
  });

  it("모르는 코드, 없는 챕터는 받지 않고 원고 글자가 들어올 길이 없다", async () => {
    const world = await setUp();
    const { finish, steps } = await draft(world);
    await steps.writeChapters();
    const bad = [
      { code: "비밀 원고", count: 1 },
      { code: "table-lowered", count: 1, message: "비밀 원고" },
      { code: "table-lowered", count: 1, chapter: 2 },
      { code: "table-lowered", count: 0.5 },
    ];

    for (const warning of bad) {
      await expect(finish({ chapterCount: 2, warnings: [warning as never] })).rejects.toMatchObject(
        codeOf("invalid-job-arguments"),
      );
    }
    expect(logs.join("\n")).not.toContain("비밀");
  });
});

describe("상한을 넘는 책 정보", () => {
  it("거절하지 않고 줄인 뒤 경고한다", async () => {
    const world = await setUp();
    const { author, start, t, view } = world;
    const { importId, credentials } = await start();
    await worker(world, credentials).runUntil("recordHash");
    await t.mutation(api.importJob.createProject, {
      ...credentials,
      // 글자는 코드 포인트로 센다. 반으로 자르면 저장할 수 없는 글자가 된다.
      title: "😀".repeat(501),
      language: `ko-${"x-abcdefgh".repeat(4)}`,
      metadata: {
        author: "가".repeat(500),
        description: "소".repeat(5001),
        subjects: Array.from({ length: 41 }, () => "주".repeat(101)),
        contributors: [{ name: "이".repeat(121), role: "역".repeat(51) }],
      },
    });
    const write = async (chapterTitle: string, first: number) =>
      await t.mutation(api.importJob.writeChapters, {
        ...{ ...credentials, first },
        chapters: [{ title: chapterTitle, doc: docOf(paragraph("글")) }],
      });
    await write("화".repeat(300), 0);
    await write("화".repeat(301), 1);
    await t.mutation(api.importJob.finish, {
      ...{ ...credentials, chapterCount: 2, warnings: [], omittedWarnings: 0 },
    });

    const [project] = await author.as.query(api.projects.list, {});
    expect(project).toMatchObject({
      ...{ title: "😀".repeat(500), language: "ko" },
      metadata: {
        ...{ author: "가".repeat(500), description: "소".repeat(5000) },
        subjects: Array.from({ length: 40 }, () => "주".repeat(100)),
        contributors: [{ name: "이".repeat(120), role: "역".repeat(50) }],
      },
    });
    // 줄인 값은 작가가 그대로 다시 저장할 수 있다.
    const { _id: projectId, title, language, metadata } = project!;
    await author.as.mutation(api.projects.save, { projectId, title, language, metadata });
    const chapters = await author.as.query(api.chapters.list, { projectId });
    expect(chapters.map((chapter) => chapter.title.length)).toEqual([300, 300]);

    const { warnings } = await view(importId);
    expect(warnings).toMatchObject([
      { code: "chapter-title-shortened", chapterId: chapters[1]!._id },
      ...["title", "language", "description", "subjects", "contributors"].map((location) => ({
        ...{ code: "book-field-shortened", location },
      })),
    ]);
  });
});

describe("저장할 수 없는 목차", () => {
  it.each([
    [
      "너무 큰",
      "toc-too-large",
      Array.from({ length: 2000 }, () => ({ title: "제".repeat(100), depth: 0, chapter: 0 })),
    ],
    ["없는 챕터를 가리키는", "toc-unusable", [{ title: "", depth: 0, chapter: 9 }]],
  ])("%s 목차는 버리고 경고하며 책은 드러난다", async (_name, code, entries) => {
    const world = await setUp();
    const { credentials, finish, importId, steps } = await draft(world);
    await steps.writeChapters();

    const writeToc = async () =>
      await world.t.mutation(api.importJob.writeToc, { ...credentials, entries });
    expect(await writeToc()).toEqual({ ended: false, value: null });
    // 답을 잃고 다시 불러도 경고는 하나다.
    expect(await writeToc()).toEqual({ ended: false, value: null });
    await finish({ chapterCount: 2 });
    expect(await world.view(importId)).toMatchObject({
      ...{ progress: { status: "done" }, warnings: [{ code }] },
    });
    expect(await world.rows("tocs")).toEqual([]);
  });
});

it("책을 읽는 모듈의 경고와 오류를 모두 받는다", () => {
  expectTypeOf<BookWarningCode>().toExtend<ImportWarningCode>();
  expectTypeOf<EpubErrorCode | `zip-${ZipErrorCode}`>().toExtend<ReportedError>();
});

it("토큰, 원고, 책 제목은 로그에 없다", async () => {
  const world = await setUp();
  const { credentials } = await world.start();
  await worker(world, credentials).runUntil();

  const kept = logs.join("\n");
  for (const secret of [credentials.token, "비밀 원고", "가져온 책", "blob.test"]) {
    expect(kept).not.toContain(secret);
  }
});
