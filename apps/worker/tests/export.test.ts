import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { png } from "@epub/backend/tests/sampleFiles.js";
import { parseEpub, readZip } from "@epub/epub";
import { BASIC_STYLE, bookStyleCss, PAPER_BOOK_STYLE } from "@epub/epub/book-style";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS, passed, say, setUp } from "./world.js";

const show = (src: string) => ({
  type: "doc",
  content: [{ type: "image", attrs: { src, alt: "" } }],
});
const failedToRun = { status: "failed-to-run", issues: [], omittedIssues: 0 };

let folder: string;
let logged: string[];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "export-test-"));
  vi.stubEnv("TMPDIR", folder);
  logged = [];
  const keep = (line: string) => {
    logged.push(line);
  };
  vi.spyOn(console, "info").mockImplementation(keep);
  vi.spyOn(console, "error").mockImplementation(keep);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  const left = await readdir(folder);
  await rm(folder, { recursive: true });
  if (left.length > 0) {
    throw new Error("작업자가 임시 파일을 남겼다");
  }
});

const entries = (event: string) =>
  logged
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((entry) => entry.event === event);

describe("책 스타일", () => {
  const styleSheetOf = async (world: Awaited<ReturnType<typeof setUp>>) => {
    const { exportId } = await world.runExport({ includeDrafts: false, validate: false });
    return (await readZip(await world.download(exportId))).get("OEBPS/style.css")?.toString();
  };

  it("저장한 스타일의 CSS 로 내보낸다", async () => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    await world.saveProject({ style: PAPER_BOOK_STYLE });
    expect(await styleSheetOf(world)).toBe(bookStyleCss(PAPER_BOOK_STYLE));
  });

  it("스타일이 생기기 전의 책은 「기본」의 CSS 로 내보낸다", async () => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    await world.forgetStyle();
    expect(await styleSheetOf(world)).toBe(bookStyleCss(BASIC_STYLE));
  });
});

describe("검증", () => {
  it("검증을 끄면 epubcheck 를 돌리지 않는다", async () => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    const { progress } = await world.runExport({ includeDrafts: false, validate: false });
    expect(progress).toMatchObject({
      status: "done",
      hasFile: true,
      validation: { status: "skipped-by-user" },
    });
    expect(world.validator).not.toHaveBeenCalled();
  });

  it("epubcheck 가 알린 문제를 그대로 적는다", async () => {
    const issues = [{ severity: "error" as const, code: "RSC-005", message: "문구", line: 3 }];
    const world = await setUp({
      validate: () => Promise.resolve({ status: "checked", issues, omittedIssues: 7 }),
    });
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({
      status: "done",
      validation: { status: "fail", issues, omittedIssues: 7 },
    });
  });

  it.each([
    ["시간을 넘기면", { status: "timed-out" as const }],
    ["러너가 죽으면", { status: "failed-to-run" as const, reason: "bad-exit" as const }],
    [
      "Sandbox 를 만들지 못하면",
      { status: "failed-to-run" as const, reason: "no-sandbox" as const, httpStatus: 402 },
    ],
  ])(
    "%s 한 번 더 하고, 또 그러면 failed-to-run 으로 끝나며 파일은 받을 수 있다",
    async (_, outcome) => {
      const world = await setUp({ validate: () => Promise.resolve(outcome) });
      await world.addChapter("1화", say("본문"));
      const { exportId, progress } = await world.runExport();
      expect(world.validator).toHaveBeenCalledTimes(2);
      expect(progress).toMatchObject({ status: "done", hasFile: true, validation: failedToRun });
      const { book } = await parseEpub(await world.download(exportId));
      expect(book.chapters).toHaveLength(1);
      expect(entries("validation.failed")).toEqual(
        [1, 2].map((attempt) => ({
          ...{ event: "validation.failed", kind: "export", jobId: exportId, attempt },
          ...outcome,
        })),
      );
    },
  );

  it("두 번째에 답하면 그 결과를 쓴다", async () => {
    const world = await setUp();
    world.validator.mockResolvedValueOnce({ status: "timed-out" });
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({ validation: passed });
    expect(world.validator).toHaveBeenCalledTimes(2);
  });

  it("epubcheck 의 답을 적지 못해도 책을 낸다", async () => {
    const world = await setUp();
    world.hooks.onCall = (path) =>
      path === "exportJob:saveValidation"
        ? Promise.reject(new TypeError("fetch failed"))
        : Promise.resolve(undefined);
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({
      ...{ status: "done", hasFile: true, validation: failedToRun },
    });
    expect(entries("validation.failed")).toMatchObject([{ status: "not-saved" }]);
  });

  it("검증할 시간이 남지 않았으면 돌리지 않고 책을 낸다", async () => {
    const world = await setUp();
    world.hooks.editRequest = (job) => ({ ...job, deadlineAt: Date.now() + 100_000 });
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({
      status: "done",
      hasFile: true,
      validation: failedToRun,
    });
    expect(world.validator).not.toHaveBeenCalled();
  });

  it("고치지 않은 책을 다시 내보내면 바이트가 같고 epubcheck 를 다시 돌리지 않는다", async () => {
    const world = await setUp();
    const image = await world.addAsset("image", "image/png", png);
    await world.addChapter("1화", show(image));
    const first = await world.runExport();
    const second = await world.runExport();
    expect(second.exportId).not.toBe(first.exportId);
    expect(second.progress).toMatchObject({ validation: passed });
    expect(await world.download(second.exportId)).toEqual(await world.download(first.exportId));
    expect(world.validator).toHaveBeenCalledTimes(1);
  });
});

describe("실패", () => {
  /** 신호가 중단될 때까지 붙잡는다. */
  const hang = (signal: AbortSignal | null | undefined) =>
    new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  const halfBody = (signal: AbortSignal | null | undefined) =>
    new Response(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(png.slice(0, 10));
          signal?.addEventListener("abort", () => controller.error(signal.reason));
        },
      }),
    );

  it.each([
    ["답이 오지 않으면", hang],
    ["바이트가 오다 멈추면", async (signal) => halfBody(signal)],
    ["Blob 이 거절하면", async () => new Response("거절", { status: 403 })],
  ] satisfies [string, NonNullable<Awaited<ReturnType<typeof setUp>>["hooks"]["onDownload"]>][])(
    "에셋을 읽을 때 %s asset-unavailable 로 끝난다",
    async (_, onDownload) => {
      const world = await setUp({ assetTimeoutMs: 100 });
      world.hooks.onDownload = onDownload;
      await world.addChapter("1화", show(await world.addAsset("image", "image/png", png)));
      expect((await world.runExport()).progress).toMatchObject({
        status: "failed",
        error: "asset-unavailable",
      });
      expect(await world.exportedAssets()).toBe(0);
      expect(entries("job.failed")).toEqual([
        expect.objectContaining({ error: "AssetUnavailable" }),
      ]);
    },
  );

  it("작업의 시간이 다 된 것은 에셋 탓으로 적지 않는다", async () => {
    const world = await setUp();
    world.hooks.editRequest = (job) => ({ ...job, deadlineAt: Date.now() + 500 });
    world.hooks.onDownload = hang;
    await world.addChapter("1화", show(await world.addAsset("image", "image/png", png)));
    expect((await world.runExport()).progress).toMatchObject({ error: "worker-failed" });
  });

  it("올리기가 멈추면 시간 제한에 걸려 실패로 끝난다", async () => {
    const world = await setUp();
    world.hooks.editRequest = (job) => ({ ...job, deadlineAt: Date.now() + 500 });
    world.hooks.onUpload = hang;
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({ error: "worker-failed" });
    expect(entries("job.failed")).toMatchObject([{ error: "TimeoutError" }]);
  });

  it("올리기가 거절되면 돌던 검증을 멈추고 더 돌리지 않는다", async () => {
    const started = Promise.withResolvers<void>();
    const world = await setUp({
      validate: (_, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve({ status: "timed-out" }));
          started.resolve();
        }),
    });
    world.hooks.onUpload = async () => {
      await started.promise;
      return new Response("거절", { status: 403 });
    };
    await world.addChapter("1화", say("본문"));
    expect((await world.runExport()).progress).toMatchObject({ error: "worker-failed" });
    expect(world.validator).toHaveBeenCalledTimes(1);
    expect(entries("job.failed")).toMatchObject([{ error: "UploadRefused", code: "http-403" }]);
  });

  it("에셋의 파일이 없으면 asset-unavailable 로 끝난다", async () => {
    const world = await setUp();
    const image = await world.addAsset("image", "image/png", png);
    await world.addChapter("1화", show(image));
    world.hooks.onCall = async (path) => {
      if (path === "exportJob:getAssetUrls") {
        await world.inDb(async ({ db }) => await db.delete("assets", image));
      }
    };
    expect((await world.runExport()).progress).toMatchObject({ error: "asset-unavailable" });
  });

  it.each([
    ["missing-title", { title: " " }],
    ["missing-language", { language: "" }],
    ["invalid-language", { language: "Korean" }],
  ])("책을 만들 수 없으면 화면이 이유를 안다: %s", async (error, change) => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    world.hooks.onCall = async (path) => {
      if (path === "exportJob:readBook") {
        await world.inDb(async ({ db }) => {
          const row = (await db.query("exportParts").take(10)).find(
            ({ part }) => part.kind === "book",
          )!;
          await db.patch("exportParts", row._id, { part: { ...row.part, ...change } as never });
        });
      }
    };
    expect((await world.runExport()).progress).toMatchObject({ status: "failed", error });
  });

  it("작가의 저장 한도를 넘으면 file-quota-exceeded 로 끝난다", async () => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    await world.inDb(async ({ db }) => {
      const usage = await db.query("ownerUsage").first();
      if (usage !== null) {
        await db.delete("ownerUsage", usage._id);
      }
      await db.insert("ownerUsage", { ownerId: world.authorId, fileBytes: 5_000_000_000 });
    });
    expect((await world.runExport()).progress).toMatchObject({ error: "file-quota-exceeded" });
    expect(world.called).not.toContain("exportJob:startValidation");
    expect(entries("job.failed")).toMatchObject([{ code: "file-quota-exceeded" }]);
  });

  it("그 밖의 오류는 worker-failed 이고, 로그에 원고와 주소와 토큰이 남지 않는다", async () => {
    const world = await setUp();
    await world.addChapter("비밀 제목", say("비밀 본문"));
    world.hooks.onCall = async (path) => {
      if (path === "exportJob:finish") {
        world.blob.files.clear();
      }
    };
    expect((await world.runExport()).progress).toMatchObject({ error: "worker-failed" });
    expect(entries("job.failed")).toHaveLength(1);
    expect(logged.join("\n")).not.toMatch(/비밀|https:|files\//u);
    expect(logged.join("\n")).not.toContain(world.requests[0]!.token);
  });
});

it("한 번에 다 받지 못하는 본문과 주소를 이어서 받는다", async () => {
  const world = await setUp();
  const images: string[] = [];
  for (let count = 0; count < 120; count += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: 가짜 데이터베이스는 mutation 을 하나씩 돌린다
    images.push(await world.addAsset("image", "image/png", png));
  }
  const content = images.map((src) => ({ type: "image", attrs: { src, alt: "" } }));
  await world.addChapter("1화", { type: "doc", content });
  const long = "가".repeat(249_000);
  const titles = Array.from({ length: 8 }, (_, index) => `${index + 2}화`);
  for (const title of titles) {
    // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 챕터의 순서다
    await world.addChapter(title, say(`${title}${long}`));
  }

  const { exportId, progress } = await world.runExport();
  expect(progress).toMatchObject({ status: "done" });
  const calls = (path: string) => world.called.filter((name) => name === path).length;
  expect([calls("exportJob:readChapters"), calls("exportJob:getAssetUrls")]).toEqual([2, 2]);
  const { book } = await parseEpub(await world.download(exportId));
  expect(book.chapters.map(({ title }) => title)).toEqual(["1화", ...titles]);
  expect(book.assets).toHaveLength(120);
});

it.each(["exportJob:readChapters", "exportJob:requestUpload", "exportJob:finish"])(
  "%s 앞에서 밀려나면 멈추고 에셋을 남기지 않는다",
  async (step) => {
    const world = await setUp();
    await world.addChapter("1화", say("본문"));
    const first = await world.begin();
    let second: typeof first | undefined;
    world.hooks.onCall = async (path) => {
      if (path === step && second === undefined) {
        second = await world.begin({ ...DEFAULTS, includeDrafts: true });
      }
    };
    await world.settle();
    await world.settle();
    expect(await world.get(first)).toEqual({ status: "superseded", supplantedBy: second });
    expect(await world.get(second!)).toMatchObject({ status: "done", hasFile: true });
    expect(await world.exportedAssets()).toBe(1);
    expect(entries("job.failed")).toEqual([]);
    expect(world.called).not.toContain("exportJob:fail");
  },
);

it("올리는 동안 밀려난 것을 알면 올리기를 멈춘다", async () => {
  const world = await setUp();
  await world.addChapter("1화", say("본문"));
  const first = await world.begin();
  const uploading = Promise.withResolvers<void>();
  let stopped = 0;
  world.hooks.onUpload = async (signal) => {
    if (stopped > 0) {
      return;
    }
    uploading.resolve();
    await new Promise((_, reject) => {
      signal?.addEventListener("abort", () => {
        stopped += 1;
        reject(signal.reason);
      });
    });
  };
  let second: typeof first | undefined;
  world.hooks.onCall = async (path) => {
    if (path === "exportJob:startValidation" && second === undefined) {
      await uploading.promise;
      second = await world.begin({ ...DEFAULTS, includeDrafts: true });
    }
  };
  await world.settle();
  await world.settle();
  expect(stopped).toBe(1);
  expect(await world.get(first)).toMatchObject({ status: "superseded" });
  expect(await world.get(second!)).toMatchObject({ status: "done" });
  expect(world.validator).toHaveBeenCalledTimes(1);
});

it("같은 요청이 두 번 와도 하나만 일한다", async () => {
  const world = await setUp();
  await world.addChapter("1화", say("본문"));
  const exportId = await world.begin();
  let isRepeated = false;
  world.hooks.editRequest = (job) => {
    if (isRepeated) {
      return job;
    }
    isRepeated = true;
    void fetch("https://worker.example/jobs/export", {
      method: "POST",
      headers: { authorization: "Bearer worker-secret" },
      body: JSON.stringify(job),
    });
    return job;
  };
  await world.settle();
  expect(await world.get(exportId)).toMatchObject({ status: "done" });
  expect(world.called.filter((path) => path === "jobs:claim")).toHaveLength(2);
  expect(world.called.filter((path) => path === "exportJob:readBook")).toHaveLength(1);
});
