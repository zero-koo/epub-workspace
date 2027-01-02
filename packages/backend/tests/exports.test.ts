// @vitest-environment node

/** 내보내기를 작가와 작업자가 부르는 함수로만 끝까지 돌린다(docs/ARCHITECTURE.md §10). */

import { nestToc } from "@epub/epub";
import { PAPER_BOOK_STYLE, WEB_NOVEL_STYLE } from "@epub/epub/book-style";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { bytesOf, png, woff2 } from "./sampleFiles.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 27, 3);
const TODAY = "2026-12-27";
const MIB = 1024 * 1024;
/** Convex 의 트랜잭션 한도(docs/adr/0018). */
const limits = {
  ...{ bytesRead: 16 * MIB, bytesWritten: 16 * MIB, databaseQueries: 4096 },
  ...{ documentsRead: 32_000, documentsWritten: 16_000, functionsScheduled: 1000 },
};

const code = (value: string) => ({ data: { code: value } });
const ended = { ended: true };
const defaults = { includeDrafts: false, validate: true };
const epub = bytesOf("PK 내보낸 책");
const textOf = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
const issue = (severity: Doc<"validationResults">["issues"][number]["severity"]) => ({
  ...{ severity, code: "RSC-005", message: "문구" },
});

const logs: Record<string, unknown>[] = [];
const entries = (event: string) => logs.filter((entry) => entry.event === event);

beforeEach(() => {
  logs.length = 0;
  for (const level of ["error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      logs.push(JSON.parse(line));
    });
  }
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("WORKER_URL", "https://worker.example");
  vi.stubEnv("WORKER_SECRET", "secret");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Options = Doc<"exports">["options"];
interface Credentials {
  jobId: Id<"exports">;
  token: string;
}

/** 「끝남」이 아닌 답의 값. */
function answerOf<Value>(answer: { ended: true } | { ended: false; value: Value }): Value {
  if (answer.ended) {
    throw new Error("끝난 작업이다");
  }
  return answer.value;
}

async function setUp() {
  const blob = memoryBlob();
  const { t, author, stranger } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });
  const sent = new Map<string, Credentials>();
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { jobId, token } = JSON.parse(init.body) as Credentials;
    sent.set(jobId, { jobId, token });
    return Promise.resolve(new Response(null, { status: 202 }));
  });

  const newProject = async () =>
    await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const projectId = await newProject();
  const addChapter = async (title: string, text = title) => {
    const chapterId = await author.as.mutation(api.chapters.create, { projectId, title });
    await author.as.mutation(api.chapters.save, { chapterId, doc: textOf(text), baseVersion: 1 });
    return chapterId;
  };
  const begin = async (options: Options = defaults, project = projectId) =>
    await author.as.mutation(api.exports.begin, { projectId: project, options });
  /** 작업자가 불릴 때까지 돌리고 받은 토큰을 준다. */
  const credentialsOf = async (exportId: Id<"exports">) => {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    return sent.get(exportId)!;
  };
  /** 내보내기를 시작해 작업자가 잡은 데까지. */
  const claimed = async (options?: Options, project?: Id<"projects">) => {
    const credentials = await credentialsOf(await begin(options, project));
    answerOf(await t.mutation(api.jobs.claim, credentials));
    return credentials;
  };
  const upload = async (credentials: Credentials, bytes = epub) => {
    const { fileId, uploadUrl } = answerOf(
      await t.action(api.exportJob.requestUpload, { ...credentials, byteSize: bytes.length }),
    );
    blob.upload(uploadUrl, bytes);
    return fileId;
  };
  const startValidation = async (credentials: Credentials, sha256 = credentials.jobId as string) =>
    answerOf(await t.mutation(api.exportJob.startValidation, { ...credentials, sha256 })).isNeeded;
  const saveValidation = async (
    credentials: Credentials,
    issues: Doc<"validationResults">["issues"],
  ) => await t.mutation(api.exportJob.saveValidation, { ...credentials, issues, omittedIssues: 0 });
  const finish = async (credentials: Credentials) =>
    await t.action(api.exportJob.finish, {
      ...credentials,
      fileId: await upload(credentials),
    });
  /** 처음부터 끝까지. */
  const complete = async (options: Options = { includeDrafts: false, validate: false }) => {
    const credentials = await claimed(options);
    await startValidation(credentials);
    answerOf(await finish(credentials));
    return credentials.jobId;
  };
  const get = async (exportId: Id<"exports">) =>
    await author.as.query(api.exports.get, { exportId });
  const readAll = async (credentials: Credentials) => {
    const chapters: { title: string; doc: string; docSchemaVersion: number }[] = [];
    let from: number | null = 0;
    while (from !== null) {
      const page: { chapters: typeof chapters; next: number | null } = answerOf(
        // biome-ignore lint/performance/noAwaitInLoops: 받은 자리에서 이어 읽는다
        await t.query(api.exportJob.readChapters, { ...credentials, from }),
      );
      chapters.push(...page.chapters);
      from = page.next;
    }
    return chapters;
  };
  const readBook = async (credentials: Credentials) =>
    answerOf(await t.query(api.exportJob.readBook, credentials));
  const rows = async <Table extends "assets" | "exportParts" | "exports" | "files">(table: Table) =>
    await t.run(async ({ db }) => await db.query(table).take(1000));

  return {
    ...{ t, author, stranger, blob, projectId, newProject, addChapter, begin, credentialsOf },
    ...{ claimed, upload, startValidation, saveValidation, finish, complete, get, readAll },
    ...{ readBook, rows },
  };
}

type World = Awaited<ReturnType<typeof setUp>>;

async function addAsset({ author, blob, projectId }: World, kind: "cover" | "font" | "image") {
  const [bytes, contentType] = kind === "font" ? [woff2, "font/woff2"] : [png, "image/png"];
  const [reserved] = await author.as.action(api.assets.requestUploads, {
    projectId,
    uploads: [{ kind, contentType: contentType as string, byteSize: (bytes as Uint8Array).length }],
  });
  blob.upload(reserved!.uploadUrl, bytes as Uint8Array);
  const [registered] = await author.as.action(api.assets.register, {
    projectId,
    fileIds: [reserved!.fileId],
  });
  return (registered as { assetId: Id<"assets"> }).assetId;
}

describe("시작한 시점의 책", () => {
  it("도중에 저장하고, 옮기고, 지우고, 이름을 바꿔도 결과가 같다", async () => {
    const world = await setUp();
    const { t, author, projectId, addChapter, claimed, readAll, readBook } = world;
    const [first, second, third] = [
      await addChapter("1화"),
      await addChapter("2화"),
      await addChapter("3화"),
    ];
    const [cover, font] = [await addAsset(world, "cover"), await addAsset(world, "font")];
    await author.as.mutation(api.projects.save, {
      ...{ projectId, coverAssetId: cover, coverColor: "teal" },
    });
    await t.run(async ({ db }) => {
      await db.insert("tocs", {
        projectId,
        entries: [
          { depth: 0, title: "1부" },
          { depth: 1, chapterId: first },
          { depth: 1, chapterId: second, title: "둘째" },
          { depth: 0, chapterId: third },
        ],
      });
    });
    const credentials = await claimed();
    const before = [await readBook(credentials), await readAll(credentials)];
    expect(before).toEqual([
      {
        projectId,
        modifiedAt: expect.any(Number),
        title: "책",
        language: "ko",
        metadata: { subjects: [], contributors: [] },
        style: WEB_NOVEL_STYLE,
        coverAssetId: cover,
        fontAssetIds: [font],
        toc: [
          { depth: 0, title: "1부" },
          { depth: 1, title: "1화", chapter: 0 },
          { depth: 1, title: "둘째", chapter: 1 },
          { depth: 0, title: "3화", chapter: 2 },
        ],
      },
      ["1화", "2화", "3화"].map((title) => ({ title, doc: textOf(title), docSchemaVersion: 2 })),
    ]);

    await author.as.mutation(api.chapters.save, {
      ...{ chapterId: first, doc: textOf("고친 본문"), baseVersion: 2 },
    });
    await author.as.mutation(api.chapterOps.move, { chapterId: third, after: null });
    await author.as.mutation(api.chapters.remove, { chapterId: second });
    await author.as.mutation(api.chapters.rename, { chapterId: first, title: "고친 제목" });
    await author.as.mutation(api.chapters.setDraft, { chapterId: first, isDraft: true });
    await author.as.mutation(api.projects.save, {
      projectId,
      title: "고친 책",
      style: PAPER_BOOK_STYLE,
      coverAssetId: null,
    });
    await author.as.mutation(api.assets.removeFont, { assetId: font });
    await addChapter("4화");
    for (const run of [
      internal.cleanup.autosaves.run,
      internal.cleanup.chapters.run,
      internal.cleanup.exportParts.run,
      internal.cleanup.files.run,
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: 정리 작업을 차례로 돌린다
      await t.mutation(run, {});
    }

    expect([await readBook(credentials), await readAll(credentials)]).toEqual(before);
    const urls = answerOf(
      await t.action(api.exportJob.getAssetUrls, { ...credentials, assetIds: [font, cover] }),
    );
    expect(urls.map(({ assetId, mediaType }) => [assetId, mediaType])).toEqual([
      [font, "font/woff2"],
      [cover, "image/png"],
    ]);
    expect(urls.map(({ url }) => world.blob.download(url))).toEqual([woff2, png]);
  });

  it("스타일을 저장하지 않은 책은 작업자에게 스타일을 주지 않는다", async () => {
    const { t, projectId, addChapter, claimed, readBook } = await setUp();
    await addChapter("1화");
    // 책 스타일이 생기기 전에 만든 책.
    await t.run(async ({ db }) => await db.patch("projects", projectId, { style: undefined }));
    expect(await readBook(await claimed())).not.toHaveProperty("style");
  });

  it("초안은 옵션대로 빼거나 넣고 목차의 번호를 맞춘다", async () => {
    const { t, author, projectId, addChapter, claimed, readAll, readBook } = await setUp();
    const [draft, published] = [await addChapter("초안"), await addChapter("1화")];
    await author.as.mutation(api.chapters.setDraft, { chapterId: draft, isDraft: true });
    await t.run(async ({ db }) => {
      await db.insert("tocs", {
        projectId,
        entries: [
          { depth: 0, chapterId: draft },
          { depth: 1, chapterId: published },
        ],
      });
    });

    const without = await claimed();
    expect((await readAll(without)).map(({ title }) => title)).toEqual(["1화"]);
    expect(nestToc((await readBook(without)).toc!)).toEqual([
      { title: "초안", children: [{ title: "1화", chapter: 0, children: [] }] },
    ]);
    const included = await claimed({ includeDrafts: true, validate: true });
    expect((await readAll(included)).map(({ title }) => title)).toEqual(["초안", "1화"]);
    expect((await readBook(included)).toc).toEqual([
      { depth: 0, title: "초안", chapter: 0 },
      { depth: 1, title: "1화", chapter: 1 },
    ]);
  });

  it("목차가 없는 책은 표지, 폰트, 목차를 비워 준다", async () => {
    const { addChapter, claimed, readBook } = await setUp();
    await addChapter("1화");

    expect(await readBook(await claimed())).toMatchObject({
      ...{ toc: null, coverAssetId: null, fontAssetIds: [] },
    });
  });

  it("제목이나 언어가 비었거나 넣을 챕터가 없으면 세지 않고 거절한다", async () => {
    const { t, author, projectId, addChapter, begin, rows } = await setUp();
    await expect(begin()).rejects.toMatchObject(code("no-chapters"));
    const chapterId = await addChapter("1화");
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
    await expect(begin()).rejects.toMatchObject(code("no-chapters"));
    await author.as.mutation(api.projects.save, { projectId, title: " " });
    await expect(begin()).rejects.toMatchObject(code("missing-title"));
    await author.as.mutation(api.projects.save, { projectId, title: "책", language: "" });
    await expect(begin()).rejects.toMatchObject(code("missing-language"));

    expect(await rows("exports")).toEqual([]);
    expect(await t.run(async ({ db }) => await db.query("usageDays").take(1))).toEqual([]);
  });
});

describe("같은 요청과 밀어내기", () => {
  it("같은 버전과 옵션이면 같은 내보내기다", async () => {
    const { addChapter, begin, claimed, rows } = await setUp();
    await addChapter("1화");

    const [one, two] = await Promise.all([begin(), begin()]);
    expect(two).toBe(one);
    const { jobId } = await claimed();
    expect(jobId).toBe(one);
    expect(await begin()).toBe(one);
    expect(await rows("exports")).toHaveLength(1);
  });

  it("끝난 뒤에는 같은 책도 새로 내보낸다", async () => {
    const { addChapter, begin, complete } = await setUp();
    await addChapter("1화");
    const done = await complete();

    expect(await begin({ includeDrafts: false, validate: false })).not.toBe(done);
  });

  it("버전이나 옵션이 다르면 앞의 것을 밀어내고 사슬을 따라갈 수 있다", async () => {
    const { addChapter, author, begin, get, projectId } = await setUp();
    await addChapter("1화");
    const ids = [await begin()];
    vi.setSystemTime(NOW + MINUTE);
    ids.push(await begin({ includeDrafts: true, validate: true }));
    ids.push(await begin({ includeDrafts: true, validate: false }));
    await addChapter("2화");
    ids.push(await begin({ includeDrafts: true, validate: false }));

    expect(new Set(ids).size).toBe(4);
    const followed: Id<"exports">[] = [];
    let next: Id<"exports"> | null = ids[0]!;
    while (next !== null) {
      followed.push(next);
      // biome-ignore lint/performance/noAwaitInLoops: 앞의 답이 다음 id 를 준다
      const { progress }: Awaited<ReturnType<typeof get>> = await get(next);
      next = progress.status === "superseded" ? progress.supplantedBy : null;
    }
    expect(followed).toEqual(ids);
    expect(entries("job.ended")).toEqual(
      ids.slice(0, 3).map((jobId) => ({
        ...{ event: "job.ended", kind: "export", jobId, projectId, userId: author.id },
        ...{ result: "superseded", ms: expect.any(Number) },
      })),
    );
    expect(entries("job.ended")[0]!.ms).toBeCloseTo(MINUTE, -3);
  });

  it("책 스타일이 바뀌면 새 내보내기다", async () => {
    const { addChapter, author, begin, projectId } = await setUp();
    await addChapter("1화");
    const before = await begin();
    await author.as.mutation(api.projects.save, { projectId, style: PAPER_BOOK_STYLE });
    expect(await begin()).not.toBe(before);
  });

  it.each(["font", "removed font"])("폰트가 바뀌면(%s) 새 내보내기다", async (change) => {
    const world = await setUp();
    await world.addChapter("1화");
    const font = await addAsset(world, "font");
    const before = await world.begin();
    // 아직 아무 데도 보이지 않는 이미지는 결과를 바꾸지 않는다.
    await addAsset(world, "image");
    expect(await world.begin()).toBe(before);

    await (change === "font"
      ? addAsset(world, "font")
      : world.author.as.mutation(api.assets.removeFont, { assetId: font }));

    expect(await world.begin()).not.toBe(before);
  });

  it("올린 뒤에 밀려나면 에셋이 없고 파일은 버려진 업로드로 지워진다", async () => {
    const world = await setUp();
    const { t, addChapter, claimed, upload, startValidation, begin, rows, blob } = world;
    await addChapter("1화");
    const old = await claimed();
    await startValidation(old);
    const fileId = await upload(old);
    const next = await begin({ includeDrafts: true, validate: true });

    expect(await t.action(api.exportJob.finish, { ...old, fileId })).toEqual(ended);
    expect(await t.query(api.exportJob.readBook, old)).toEqual(ended);
    expect(await rows("assets")).toEqual([]);
    expect((await world.get(old.jobId)).progress).toEqual({
      ...{ status: "superseded", supplantedBy: next },
    });

    vi.setSystemTime(NOW + 2 * HOUR);
    await t.mutation(internal.cleanup.abandoned.run, {});
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
    expect(await rows("files")).toEqual([]);
    expect(blob.files.size).toBe(0);
  });

  it("휴지통에 넣으면 실패로 끝나고, 되살린 뒤에는 새로 내보낸다", async () => {
    const { t, author, projectId, addChapter, claimed, begin, get } = await setUp();
    await addChapter("1화");
    const old = await claimed();
    await author.as.mutation(api.trash.move, { projectId });
    expect(await t.query(api.exportJob.readBook, old)).toEqual(ended);
    await author.as.mutation(api.trash.restore, { projectId });

    expect((await get(old.jobId)).progress).toMatchObject({
      ...{ status: "failed", error: "project-trashed" },
    });
    expect(entries("job.ended")).toMatchObject([
      { jobId: old.jobId, result: "failed", error: "project-trashed" },
    ]);
    expect(await begin()).not.toBe(old.jobId);
  });

  it("확인을 마치고 적기 직전에 밀려나도 에셋이 없다", async () => {
    const { t, addChapter, claimed, upload, startValidation, begin, rows } = await setUp();
    await addChapter("1화");
    const old = await claimed();
    await startValidation(old);
    const fileId = await upload(old);
    await begin({ includeDrafts: true, validate: true });
    const head = { byteSize: epub.length, etag: "etag" };

    expect(await t.mutation(internal.exportJob.complete, { ...old, fileId, head })).toEqual(ended);
    expect(await rows("assets")).toEqual([]);
    expect(entries("job.ended")).toMatchObject([{ jobId: old.jobId, result: "superseded" }]);
  });
});

describe("하루 한도", () => {
  const usageOf = async ({ t }: World) =>
    await t.run(async ({ db }) => await db.query("usageDays").take(10));
  const use = async ({ t, author }: World, used: { exports: number; validations: number }) =>
    await t.run(
      async ({ db }) => await db.insert("usageDays", { ownerId: author.id, date: TODAY, ...used }),
    );

  it("30번째는 되고 31번째는 거절하며 진행 중인 것을 그대로 둔다", async () => {
    const world = await setUp();
    await world.addChapter("1화");
    await use(world, { exports: 29, validations: 3 });
    const last = await world.begin();
    // 같은 요청은 새로 세지 않는다.
    expect(await world.begin()).toBe(last);

    await expect(world.begin({ includeDrafts: true, validate: true })).rejects.toMatchObject(
      code("export-limit-reached"),
    );

    expect(await usageOf(world)).toMatchObject([{ date: TODAY, exports: 30, validations: 3 }]);
    expect((await world.get(last)).progress).toEqual({ status: "pending" });
    vi.setSystemTime(Date.UTC(2026, 11, 28));
    expect(await world.begin({ includeDrafts: true, validate: true })).not.toBe(last);
  });

  it("작가의 모든 책을 함께 센다", async () => {
    const world = await setUp();
    const { author, addChapter, newProject, begin } = world;
    await addChapter("1화");
    const other = await newProject();
    await author.as.mutation(api.chapters.create, { projectId: other, title: "1화" });
    await use(world, { exports: 29, validations: 0 });
    await begin();

    await expect(begin(defaults, other)).rejects.toMatchObject(code("export-limit-reached"));
  });

  it("검증은 50번째까지 돌리고, 51번째는 건너뛰지만 내보내기는 끝난다", async () => {
    const world = await setUp();
    const { addChapter, claimed, startValidation, saveValidation, finish, get } = world;
    await addChapter("1화");
    await use(world, { exports: 0, validations: 49 });

    const fiftieth = await claimed();
    expect(await startValidation(fiftieth)).toBe(true);
    // 답을 잃고 다시 불러도 한 번만 센다.
    expect(await startValidation(fiftieth)).toBe(true);
    expect(await usageOf(world)).toMatchObject([{ validations: 50 }]);
    await saveValidation(fiftieth, []);
    await finish(fiftieth);
    expect((await get(fiftieth.jobId)).progress).toMatchObject({ validation: { status: "pass" } });

    const over = await claimed();
    expect(await startValidation(over)).toBe(false);
    await expect(saveValidation(over, [])).rejects.toMatchObject(code("validation-skipped"));
    await finish(over);
    expect((await get(over.jobId)).progress).toMatchObject({
      ...{ status: "done", hasFile: true },
      validation: { status: "skipped-rate-limited", issues: [], omittedIssues: 0 },
    });
  });
});

describe("검증 결과", () => {
  it.each([
    ["pass", [issue("warning")]],
    ["pass", []],
    ["fail", [issue("warning"), issue("error")]],
    ["fail", [issue("fatal")]],
  ] as const)("%s 를 알린 문제와 함께 적는다", async (status, issues) => {
    const { addChapter, claimed, startValidation, saveValidation, finish, get } = await setUp();
    await addChapter("1화");
    const credentials = await claimed();
    expect(await startValidation(credentials)).toBe(true);
    await saveValidation(credentials, [...issues]);
    await finish(credentials);

    expect((await get(credentials.jobId)).progress).toEqual({
      ...{ status: "done", finishedAt: expect.any(Number), hasFile: true },
      validation: { status, issues: expect.arrayContaining([...issues]), omittedIssues: 0 },
    });
    expect(entries("job.ended")).toMatchObject([
      { kind: "export", jobId: credentials.jobId, result: "done", validation: status },
    ]);
    // 경고는 오류로 세지 않는다.
    expect(entries("epubcheck.errors_by_code")).toMatchObject(
      status === "fail" ? [{ jobId: credentials.jobId, byCode: { "RSC-005": 1 } }] : [],
    );
  });

  it("결과를 보내지 않고 끝내면 failed-to-run 이고 파일은 받을 수 있다", async () => {
    const world = await setUp();
    const { author, blob, addChapter, claimed, startValidation, finish, get } = world;
    await addChapter("1화");
    const credentials = await claimed();
    await startValidation(credentials);
    await finish(credentials);

    expect((await get(credentials.jobId)).progress).toMatchObject({
      validation: { status: "failed-to-run" },
    });
    const url = await author.as.action(api.exports.getDownloadUrl, {
      exportId: credentials.jobId,
    });
    expect(blob.download(url)).toEqual(epub);
  });

  it("작가가 끄면 캐시와 한도를 쓰지 않고 skipped-by-user 다", async () => {
    const { t, addChapter, complete, get } = await setUp();
    await addChapter("1화");
    const exportId = await complete({ includeDrafts: false, validate: false });

    expect((await get(exportId)).progress).toMatchObject({
      validation: { status: "skipped-by-user" },
    });
    expect(await t.run(async ({ db }) => await db.query("validationRuns").take(1))).toEqual([]);
    expect(entries("epubcheck.requested")).toMatchObject([
      { jobId: exportId, answer: "skipped-by-user" },
    ]);
  });

  it("고치지 않은 책을 다시 내보내면 작업자가 받는 책이 같아 해시도 같다", async () => {
    const { addChapter, claimed, startValidation, finish, readBook, readAll } = await setUp();
    await addChapter("1화");
    const read = async (credentials: Credentials) => [
      await readBook(credentials),
      await readAll(credentials),
    ];
    const first = await claimed();
    const before = await read(first);
    await startValidation(first);
    await finish(first);
    vi.setSystemTime(NOW + HOUR);

    const second = await claimed();
    expect(second.jobId).not.toBe(first.jobId);
    expect(await read(second)).toEqual(before);
    await addChapter("2화");
    const [changed] = await read(await claimed());
    expect(changed).toMatchObject({ modifiedAt: expect.closeTo(NOW + HOUR, -3) });
  });

  it("같은 파일은 다시 돌리지도 세지도 않고 앞의 결과를 쓴다", async () => {
    const world = await setUp();
    const { t, addChapter, claimed, startValidation, saveValidation, finish, get } = world;
    await addChapter("1화");
    const first = await claimed();
    await startValidation(first, "같은 해시");
    await saveValidation(first, [issue("error")]);
    await finish(first);

    const second = await claimed();
    expect(await startValidation(second, "같은 해시")).toBe(false);
    // 다시 불러도 한 번만 센다.
    expect(await startValidation(second, "같은 해시")).toBe(false);
    await finish(second);
    expect(entries("epubcheck.requested")).toEqual([
      { event: "epubcheck.requested", jobId: first.jobId, answer: "run" },
      { event: "epubcheck.requested", jobId: second.jobId, answer: "cached" },
    ]);
    expect(entries("epubcheck.errors_by_code")).toHaveLength(1);

    expect((await get(second.jobId)).progress).toMatchObject({
      validation: { status: "fail", issues: [issue("error")] },
    });
    const runs = await t.run(async ({ db }) => await db.query("validationRuns").take(10));
    expect(runs).toMatchObject([{ count: 1 }]);
  });
});

describe("끝내기", () => {
  it("해시와 크기를 파일에 적고 에셋 하나를 만든다", async () => {
    const { addChapter, complete, rows, projectId } = await setUp();
    await addChapter("1화");
    const exportId = await complete();

    const [file] = await rows("files");
    expect(file).toMatchObject({
      ...{ projectId, kind: "export-epub", contentType: "application/epub+zip" },
      ...{ sha256: exportId, byteSize: epub.length, state: { kind: "stored" } },
    });
    expect(await rows("assets")).toMatchObject([{ kind: "export-epub", fileId: file!._id }]);
  });

  it("올리지 않았거나, 크기가 다르거나, 검증 단계를 건너뛰었거나, 결과물이 아니면 거절한다", async () => {
    const world = await setUp();
    const { t, blob, addChapter, claimed, upload, startValidation, rows } = world;
    await addChapter("1화");
    const image = await addAsset(world, "image");
    const credentials = await claimed();
    const finishWith = async (target: Id<"files">) =>
      await t.action(api.exportJob.finish, { ...credentials, fileId: target });
    const uploaded = await upload(credentials);
    await expect(finishWith(uploaded)).rejects.toMatchObject(code("validation-not-started"));
    await startValidation(credentials);

    const { fileId: imageFile } = (await rows("assets")).find(({ _id }) => _id === image)!;
    await expect(finishWith(imageFile)).rejects.toMatchObject(code("not-found"));
    const { fileId, uploadUrl } = answerOf(
      await t.action(api.exportJob.requestUpload, { ...credentials, byteSize: 100 }),
    );
    await expect(finishWith(fileId)).rejects.toMatchObject(code("file-not-uploaded"));
    blob.upload(uploadUrl, epub);
    await expect(finishWith(fileId)).rejects.toMatchObject(code("file-size-mismatch"));
    expect((await rows("assets")).map(({ kind }) => kind)).toEqual(["image"]);
    expect(await finishWith(uploaded)).toEqual({ ended: false, value: null });
    // 답을 잃고 다시 부른 것이다.
    expect(await finishWith(uploaded)).toEqual(ended);
  });

  it("작가의 저장 한도를 넘는 결과물은 주소를 주지 않고, 작업자가 이유를 남긴다", async () => {
    const { t, addChapter, claimed, get } = await setUp();
    await addChapter("1화");
    const credentials = await claimed();

    await expect(
      t.action(api.exportJob.requestUpload, { ...credentials, byteSize: 5_000_000_001 }),
    ).rejects.toMatchObject(code("file-quota-exceeded"));
    await t.mutation(api.exportJob.fail, { ...credentials, error: "file-quota-exceeded" });

    expect((await get(credentials.jobId)).progress).toEqual({
      ...{ status: "failed", finishedAt: expect.any(Number), error: "file-quota-exceeded" },
    });
    expect(await t.query(api.exportJob.readBook, credentials)).toEqual(ended);
  });

  it("에셋 주소는 100개까지 한 번에 준다", async () => {
    const world = await setUp();
    await world.addChapter("1화");
    const image = await addAsset(world, "image");
    const credentials = await world.claimed();
    const ask = async (count: number) =>
      await world.t.action(api.exportJob.getAssetUrls, {
        ...credentials,
        assetIds: Array.from({ length: count }, () => image),
      });

    expect(answerOf(await ask(100))).toHaveLength(100);
    await expect(ask(101)).rejects.toMatchObject(code("too-many-assets"));
  });

  it("가져오기 작업의 토큰으로는 부를 수 없다", async () => {
    const { t, author } = await setUp();
    const { hashToken } = await import("../convex/jobAccess.js");
    const tokenHash = await hashToken("토큰");
    const jobId = await t.run(
      async ({ db }) =>
        await db.insert("imports", {
          ...{ ownerId: author.id, requestKey: "k", warnings: [], omittedWarnings: 0 },
          progress: { status: "parsing", tokenHash, deadlineAt: NOW + HOUR },
        }),
    );

    await expect(t.query(api.exportJob.readBook, { jobId, token: "토큰" })).rejects.toMatchObject(
      code("not-found"),
    );
  });
});

describe("파일 보관", () => {
  it("최근 5개만 남기고 나머지는 15분 뒤 지우며 기록과 검증 결과는 남긴다", async () => {
    const world = await setUp();
    const { t, author, projectId, blob, addChapter, complete } = world;
    await addChapter("1화");
    const exportIds: Id<"exports">[] = [];
    for (let count = 0; count < 7; count += 1) {
      // 올리기 주소의 유예(1시간)가 아니라 15분을 보려고 사이를 띄운다.
      vi.setSystemTime(NOW + count * 2 * HOUR);
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 내보낸다
      exportIds.push(await complete());
    }
    const finishedAt = Date.now();
    const list = async () => await author.as.query(api.exports.list, { projectId });
    const download = async (exportId: Id<"exports">) =>
      await author.as.action(api.exports.getDownloadUrl, { exportId });
    const deleteFiles = async (at: number) => {
      vi.setSystemTime(at);
      await t.mutation(internal.cleanup.files.run, {});
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    };

    const listed = await list();
    expect(listed.map(({ exportId }) => exportId)).toEqual(exportIds.toReversed());
    expect(listed.map(({ progress }) => progress.status === "done" && progress.hasFile)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(listed.at(-1)?.progress).toMatchObject({
      ...{ status: "done", validation: { status: "skipped-by-user", errors: 0, warnings: 0 } },
    });
    await expect(download(exportIds[1]!)).rejects.toMatchObject(code("export-file-gone"));
    expect(blob.download(await download(exportIds[2]!))).toEqual(epub);

    await deleteFiles(finishedAt + 15 * MINUTE - SECOND);
    expect(blob.files.size).toBe(6);
    await deleteFiles(finishedAt + 15 * MINUTE + SECOND);
    expect(blob.files.size).toBe(5);
    expect(await list()).toEqual(listed);
  });

  it("다른 책의 파일은 세지 않는다", async () => {
    const { author, addChapter, complete, newProject, claimed, startValidation, finish, rows } =
      await setUp();
    await addChapter("1화");
    for (let count = 0; count < 5; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 내보낸다
      await complete();
    }
    const other = await newProject();
    await author.as.mutation(api.chapters.create, { projectId: other, title: "1화" });
    const credentials = await claimed(defaults, other);
    await startValidation(credentials);
    await finish(credentials);

    expect(await rows("assets")).toHaveLength(6);
  });
});

describe("작가에게 보이는 것", () => {
  it("목록은 밀려난 것을 빼고 오류와 경고의 수만 준다", async () => {
    const { author, projectId, addChapter, claimed, ...world } = await setUp();
    await addChapter("1화");
    const done = await claimed();
    await world.startValidation(done);
    await world.saveValidation(done, [issue("fatal"), issue("error"), issue("warning")]);
    await world.finish(done);
    await world.begin();
    const running = await world.begin({ includeDrafts: true, validate: true });

    const listed = await author.as.query(api.exports.list, { projectId });
    expect(listed).toMatchObject([
      { exportId: running, progress: { status: "pending" } },
      {
        exportId: done.jobId,
        progress: { validation: { status: "fail", errors: 2, warnings: 1 } },
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain("문구");
  });

  it("끝난 것은 최근 10개를 준다", async () => {
    const { author, projectId, addChapter, complete } = await setUp();
    await addChapter("1화");
    const exportIds: Id<"exports">[] = [];
    for (let count = 0; count < 11; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 내보낸다
      exportIds.push(await complete());
    }

    const listed = await author.as.query(api.exports.list, { projectId });
    expect(listed.map(({ exportId }) => exportId)).toEqual(exportIds.toReversed().slice(0, 10));
  });

  it("토큰의 해시를 주지 않는다", async () => {
    const { author, projectId, addChapter, claimed, get } = await setUp();
    await addChapter("1화");
    const { jobId } = await claimed();

    expect((await get(jobId)).progress).toEqual({ status: "packaging" });
    const [listed] = await author.as.query(api.exports.list, { projectId });
    expect(listed?.progress).toEqual({ status: "packaging" });
  });

  it("다운로드 주소는 끝난 자기 것만, 누를 때마다 새로, 15분 동안 듣는다", async () => {
    const { author, stranger, blob, addChapter, complete, begin } = await setUp();
    await addChapter("1화");
    const exportId = await complete();
    const download = async (who: typeof author, id: Id<"exports">) =>
      await who.as.action(api.exports.getDownloadUrl, { exportId: id });

    await expect(download(stranger, exportId)).rejects.toMatchObject(code("not-found"));
    const issuedAt = Date.now();
    const url = await download(author, exportId);
    expect(await download(author, exportId)).not.toBe(url);
    vi.setSystemTime(issuedAt + 15 * MINUTE - SECOND);
    expect(blob.download(url)).toEqual(epub);
    vi.setSystemTime(issuedAt + 15 * MINUTE + SECOND);
    expect(() => blob.download(url)).toThrow();
    await expect(download(author, await begin())).rejects.toMatchObject(code("export-file-gone"));
  });
});

describe("큰 책", () => {
  /** 챕터가 `count` 개인 책. 본문은 하나를 함께 쓴다. */
  async function fill(
    { t, projectId }: World,
    {
      count,
      title = "가".repeat(60),
      doc = textOf("가"),
      memo,
    }: { count: number; title?: string; doc?: string; memo?: string },
  ) {
    const bodyId = await t.run(
      async ({ db }) => await db.insert("chapterBodies", { projectId, doc }),
    );
    await t.run(async ({ db }) => {
      const ids = await Promise.all(
        Array.from({ length: count }, async (_, position) => {
          const chapterId = await db.insert("chapters", {
            ...{ projectId, position, title, isDraft: false },
          });
          await db.insert("chapterVersions", {
            ...{ projectId, chapterId, version: 1, bodyId, docSchemaVersion: 1, wordCount: 1 },
            ...{ savedAt: 0, source: "manual", ...(memo !== undefined && { memo }) },
          });
          return chapterId;
        }),
      );
      await db.insert("tocs", {
        projectId,
        entries: ids.slice(0, 8192).map((chapterId) => ({ depth: 0, chapterId })),
      });
    });
  }
  const beginWithin = async ({ author, projectId }: World) =>
    await author.as.run(
      async (ctx) =>
        await ctx.runMutation(
          api.exports.begin,
          { projectId, options: defaults },
          // 배포 전체가 1초에 쓸 수 있는 크기다(ADR-0021).
          { transactionLimits: { ...limits, bytesWritten: 4 * MIB } },
        ),
    );

  it("제목이 모두 60자인 8 192챕터 책을 한도 안에서 시작하고, 읽고, 정리한다", async () => {
    const world = await setUp();
    const { t, credentialsOf, readAll, rows } = world;
    await fill(world, { count: 8192 });

    const credentials = await credentialsOf(await beginWithin(world));
    const book = answerOf(
      await t.run(
        async (ctx) =>
          await ctx.runQuery(api.exportJob.readBook, credentials, { transactionLimits: limits }),
      ),
    );
    expect(book.toc).toHaveLength(8192);
    expect(book.toc?.at(-1)?.chapter).toBe(8191);
    expect(await readAll(credentials)).toHaveLength(8192);

    const count = (await rows("exportParts")).length;
    vi.setSystemTime(NOW + HOUR - MINUTE);
    await t.mutation(internal.cleanup.exportParts.run, {});
    expect(await rows("exportParts")).toHaveLength(count);
    vi.setSystemTime(NOW + HOUR + MINUTE);
    await t.run(
      async (ctx) =>
        await ctx.runMutation(internal.cleanup.exportParts.run, {}, { transactionLimits: limits }),
    );
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
    expect(await rows("exportParts")).toEqual([]);
  }, 60_000);

  it.each([
    ["제목이 모두 300자인 8 192챕터", { count: 8192, title: "𠮷".repeat(300) }],
    ["챕터가 8 193개인", { count: 8193 }],
    ["메모가 모두 긴", { count: 8192, memo: "𠮷".repeat(500) }],
  ])(
    "%s 책은 구별되는 오류로 거절한다",
    async (_name, book) => {
      const world = await setUp();
      await fill(world, book);

      await expect(beginWithin(world)).rejects.toMatchObject(code("export-too-large"));
      expect(await world.rows("exports")).toEqual([]);
    },
    60_000,
  );

  it("본문을 약 4 MB 씩 나눠 읽는다", async () => {
    const world = await setUp();
    await fill(world, { count: 20, doc: "a".repeat(1_000_000) });
    const credentials = await world.credentialsOf(await world.begin());
    const { chapters, next } = answerOf(
      await world.t.run(
        async (ctx) =>
          await ctx.runQuery(
            api.exportJob.readChapters,
            { ...credentials, from: 0 },
            { transactionLimits: limits },
          ),
      ),
    );

    expect([chapters.length, next]).toEqual([4, 4]);
    expect(await world.readAll(credentials)).toHaveLength(20);
  });
});
