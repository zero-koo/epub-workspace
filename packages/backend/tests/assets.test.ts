import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { bytesOf, gif, joined, jpeg, png, pngOf, webp, woff2 } from "./sampleFiles.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 26);

const code = (value: string) => ({ data: { code: value } });
const notFound = code("not-found");
const unauthenticated = code("unauthenticated");

type UploadKind = "image" | "cover" | "font";
interface Declared {
  kind: UploadKind;
  contentType: string;
  byteSize: number;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function setUp() {
  const blob = memoryBlob();
  const { t, author, stranger, loggedOut } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });
  const newProject = async (who = author) =>
    await who.as.mutation(api.projects.create, { title: "새 책", language: "ko" });
  const projectId = await newProject();

  const request = async (declared: Declared, project = projectId) =>
    await author.as.action(api.assets.requestUpload, { projectId: project, ...declared });

  /** 주소를 받아 올린다. 신고한 크기는 따로 주지 않으면 실제 크기다. */
  const upload = async (
    kind: UploadKind,
    contentType: string,
    bytes: Uint8Array,
    byteSize = bytes.length,
  ) => {
    const { fileId, uploadUrl } = await request({ kind, contentType, byteSize });
    blob.upload(uploadUrl, bytes);
    return fileId;
  };
  const register = async (fileId: Id<"files">, project = projectId) =>
    await author.as.action(api.assets.register, { projectId: project, fileId });
  const store = async (kind: UploadKind, contentType: string, bytes: Uint8Array) =>
    await register(await upload(kind, contentType, bytes));

  const file = async (fileId: Id<"files">) =>
    await t.run(async ({ db }) => await db.get("files", fileId));
  const asset = async (assetId: Id<"assets">) =>
    await t.run(async ({ db }) => await db.get("assets", assetId));
  const rows = async (table: "files" | "assets") =>
    await t.run(async ({ db }) => await db.query(table).take(200));

  return {
    ...{ t, author, stranger, loggedOut, blob, projectId, newProject },
    ...{ request, upload, register, store, file, asset, rows },
  };
}

describe("assets.requestUpload", () => {
  it.each([
    ["image", "image/png", 10_000_000],
    ["image", "image/jpeg", 10_000_000],
    ["image", "image/webp", 10_000_000],
    ["image", "image/gif", 10_000_000],
    ["cover", "image/png", 10_000_000],
    ["cover", "image/jpeg", 10_000_000],
    ["cover", "image/webp", 10_000_000],
    ["font", "font/woff2", 2_000_000],
  ] as const)("%s 는 %s 를 %d바이트까지 받는다", async (kind, contentType, byteSize) => {
    const { request, file, rows, projectId, author } = await setUp();

    const { fileId } = await request({ kind, contentType, byteSize });
    expect(await file(fileId)).toMatchObject({
      ownerId: author.id,
      projectId,
      kind,
      contentType,
      byteSize,
      state: { kind: "reserved" },
    });

    await expect(request({ kind, contentType, byteSize: byteSize + 1 })).rejects.toMatchObject(
      code("file-too-large"),
    );
    expect(await rows("files")).toHaveLength(1);
  });

  it.each([
    ["cover", "image/gif", "file-type-not-allowed"],
    ["cover", "image/svg+xml", "file-type-not-allowed"],
    ["cover", "font/woff2", "file-type-not-allowed"],
    ["image", "image/svg+xml", "svg-not-supported-yet"],
    ["image", "image/bmp", "file-type-not-allowed"],
    ["image", "text/html", "file-type-not-allowed"],
    ["font", "font/ttf", "file-type-not-allowed"],
    ["font", "font/otf", "file-type-not-allowed"],
    ["font", "application/vnd.ms-fontobject", "file-type-not-allowed"],
    ["font", "image/png", "file-type-not-allowed"],
  ] as const)("%s 는 %s 를 %s 로 거절하고 예약하지 않는다", async (kind, contentType, reason) => {
    const { request, rows } = await setUp();

    await expect(request({ kind, contentType, byteSize: 1 })).rejects.toMatchObject(code(reason));

    expect(await rows("files")).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])("크기로 %d 를 받지 않는다", async (byteSize) => {
    const { request } = await setUp();

    await expect(
      request({ kind: "image", contentType: "image/png", byteSize }),
    ).rejects.toMatchObject(code("invalid-file-size"));
  });

  it.each(["source-epub", "export-epub"])("작업자만 올리는 %s 는 받지 않는다", async (kind) => {
    const { request, rows } = await setUp();

    await expect(
      request({ kind: kind as UploadKind, contentType: "application/epub+zip", byteSize: 1 }),
    ).rejects.toThrow();

    expect(await rows("files")).toEqual([]);
  });

  it("주소는 10분 동안만 듣는다", async () => {
    const { request, blob } = await setUp();
    const declared = { kind: "image", contentType: "image/png", byteSize: png.length } as const;
    const early = await request(declared);
    const late = await request(declared);

    vi.setSystemTime(NOW + 10 * MINUTE - 1000);
    blob.upload(early.uploadUrl, png);
    vi.setSystemTime(NOW + 10 * MINUTE + 1000);
    expect(() => blob.upload(late.uploadUrl, png)).toThrow();
  });
});

describe("assets.register", () => {
  it.each([
    ["image", "image/png", png],
    ["image", "image/jpeg", jpeg],
    ["image", "image/webp", webp],
    ["image", "image/gif", gif],
    ["cover", "image/png", png],
  ] as const)("%s(%s) 는 orphanedAt 이 찍힌 에셋이 된다", async (...[kind, contentType, bytes]) => {
    const { upload, register, asset, file, projectId } = await setUp();
    const fileId = await upload(kind, contentType, bytes);

    const assetId = await register(fileId);

    expect(await asset(assetId)).toMatchObject({
      projectId,
      kind,
      contentType,
      fileId,
      uploadFileId: fileId,
      orphanedAt: expect.closeTo(NOW, -3),
    });
    expect((await file(fileId))?.state).toMatchObject({ kind: "stored" });
  });

  it("폰트에는 orphanedAt 을 찍지 않는다", async () => {
    const { store, asset } = await setUp();

    const font = await asset(await store("font", "font/woff2", woff2));

    expect(font).toMatchObject({ kind: "font", contentType: "font/woff2" });
    expect(font).not.toHaveProperty("orphanedAt");
  });

  it("크기와 ETag 를 Blob 이 답한 값으로 적는다", async () => {
    const { upload, register, file } = await setUp();
    const fileId = await upload("image", "image/png", png, 5000);

    await register(fileId);

    const row = await file(fileId);
    expect(row).toMatchObject({
      byteSize: png.length,
      state: { kind: "stored", etag: `etag-${row!.pathname}` },
    });
  });

  it("종류는 예약할 때 적은 값이다. GIF 를 image 로 예약해 표지로 만들 수 없다", async () => {
    const { upload, register, asset, author, projectId } = await setUp();
    const fileId = await upload("image", "image/gif", gif);

    const asCover = { projectId, fileId, kind: "cover" };
    await expect(author.as.action(api.assets.register, asCover)).rejects.toThrow();

    const coverAssetId = await register(fileId);
    expect(await asset(coverAssetId)).toMatchObject({ kind: "image" });
    await expect(
      author.as.mutation(api.projects.save, { projectId, coverAssetId }),
    ).rejects.toMatchObject(code("invalid-cover"));
  });

  it.each([
    ["JPEG 를 PNG 로 신고", "image", "image/png", jpeg, "file-type-mismatch"],
    ["GIF 를 PNG 표지로 신고", "cover", "image/png", gif, "file-type-mismatch"],
    ["HTML 을 PNG 로 신고", "image", "image/png", bytesOf("<html></html>"), "file-type-mismatch"],
    ["PNG 를 폰트로 신고", "font", "font/woff2", png, "file-type-mismatch"],
    ["폰트를 PNG 로 신고", "image", "image/png", woff2, "file-type-mismatch"],
    ["화소가 너무 많음", "image", "image/png", pngOf(10_000, 5001), "image-too-many-pixels"],
    ["크기가 없음", "image", "image/png", png.subarray(0, 8), "image-size-unknown"],
  ] as const)(
    "%s: 거절하고 파일을 deleting 으로 바꾼다",
    async (...[, kind, contentType, bytes, reason]) => {
      const { upload, register, file, rows } = await setUp();
      const fileId = await upload(kind, contentType, bytes);

      await expect(register(fileId)).rejects.toMatchObject(code(reason));

      expect((await file(fileId))?.state.kind).toBe("deleting");
      expect(await rows("assets")).toEqual([]);
      await expect(register(fileId)).rejects.toMatchObject(code("file-not-reserved"));
    },
  );

  it("5천만 화소까지는 받는다", async () => {
    const { store, asset } = await setUp();

    expect(await asset(await store("image", "image/png", pngOf(10_000, 5000)))).not.toBeNull();
  });

  it("크기가 앞 1 MB 안에 없으면 거절한다", async () => {
    const { upload, register } = await setUp();
    const filler = joined(bytesOf("\u00FF\u00E1\u00FF\u00FF"), new Uint8Array(65_533));
    const segments = Array.from({ length: 16 }, () => filler);
    const fileId = await upload(
      "image",
      "image/jpeg",
      joined(jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)),
    );

    await expect(register(fileId)).rejects.toMatchObject(code("image-size-unknown"));
  });

  it("빈 파일은 거절하고 지운다", async () => {
    const { upload, register, file } = await setUp();
    const fileId = await upload("image", "image/png", new Uint8Array(), 1);

    await expect(register(fileId)).rejects.toMatchObject(code("file-empty"));

    expect((await file(fileId))?.state.kind).toBe("deleting");
  });

  it("Blob 이 크기 제한을 놓쳐 신고보다 큰 파일도 거절하고 지운다", async () => {
    const { upload, register, file, blob } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const { pathname } = (await file(fileId))!;
    blob.files.set(pathname, { bytes: joined(png, new Uint8Array(1)), etag: "bigger" });

    await expect(register(fileId)).rejects.toMatchObject(code("file-too-large"));

    expect((await file(fileId))?.state.kind).toBe("deleting");
  });

  it("거절한 파일은 Blob 에서도 지워지고 사용량이 돌아온다", async () => {
    const { t, upload, register, blob, rows } = await setUp();
    const fileId = await upload("image", "image/png", gif);
    await expect(register(fileId)).rejects.toMatchObject(code("file-type-mismatch"));
    expect(blob.files.size).toBe(1);

    vi.setSystemTime(NOW + 10 * MINUTE + HOUR + 1000);
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));

    expect(blob.files.size).toBe(0);
    expect(await rows("files")).toEqual([]);
    const [usage] = await t.run(async ({ db }) => await db.query("ownerUsage").take(1));
    expect(usage?.fileBytes).toBe(0);
  });

  it("아직 올라오지 않았으면 예약을 남기고, 올린 뒤 다시 부르면 된다", async () => {
    const { request, register, file, blob } = await setUp();
    const { fileId, uploadUrl } = await request({
      kind: "image",
      contentType: "image/png",
      byteSize: png.length,
    });

    await expect(register(fileId)).rejects.toMatchObject(code("file-not-uploaded"));
    expect((await file(fileId))?.state.kind).toBe("reserved");

    blob.upload(uploadUrl, png);
    await register(fileId);
    expect((await file(fileId))?.state.kind).toBe("stored");
  });

  it("Blob 이 답하지 않으면 파일을 지우지 않고, 되살아나면 이어서 된다", async () => {
    const { upload, register, file, blob } = await setUp();
    const fileId = await upload("image", "image/png", png);

    blob.outage.isDown = true;
    await expect(register(fileId)).rejects.toThrow();
    expect((await file(fileId))?.state.kind).toBe("reserved");

    blob.outage.isDown = false;
    await register(fileId);
    expect((await file(fileId))?.state.kind).toBe("stored");
  });

  it("두 번 등록하면 에셋은 하나이고 같은 id 를 준다", async () => {
    const { upload, register, rows } = await setUp();
    const fileId = await upload("image", "image/png", png);

    const first = await register(fileId);

    expect(await register(fileId)).toBe(first);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("동시에 두 번 등록해도 에셋은 하나다", async () => {
    const { upload, register, rows } = await setUp();
    const fileId = await upload("image", "image/png", png);

    const [first, second] = await Promise.all([register(fileId), register(fileId)]);

    expect(second).toBe(first);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("확인에 걸릴 파일을 동시에 두 번 등록해도 둘 다 같은 이유를 받는다", async () => {
    const { upload, register } = await setUp();
    const fileId = await upload("image", "image/png", gif);

    expect(await Promise.allSettled([register(fileId), register(fileId)])).toMatchObject([
      { reason: code("file-type-mismatch") },
      { reason: code("file-type-mismatch") },
    ]);
  });

  it("확인하는 사이에 다른 등록이 끝났으면 그 에셋의 id 를 준다", async () => {
    const { author, upload, register, rows, projectId } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const first = await register(fileId);

    const second = await author.as.mutation(internal.assets.finishRegister, {
      projectId,
      fileId,
      head: { byteSize: png.length, etag: "late" },
    });

    expect(second).toBe(first);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("정화본을 따로 두어 올린 파일의 행이 없어진 에셋도 id 를 준다", async () => {
    const { t, upload, register } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const assetId = await register(fileId);
    await t.run(async ({ db }) => await db.delete("files", fileId));

    expect(await register(fileId)).toBe(assetId);
  });

  it("다른 프로젝트의 파일은 자기 것이라도 거절한다", async () => {
    const { upload, register, newProject, file } = await setUp();
    const other = await newProject();
    const reserved = await upload("image", "image/png", png);
    const stored = await upload("image", "image/png", png);
    await register(stored);

    await expect(register(reserved, other)).rejects.toMatchObject(notFound);
    await expect(register(stored, other)).rejects.toMatchObject(notFound);
    expect((await file(reserved))?.state.kind).toBe("reserved");
  });

  it.each(["source-epub", "export-epub"] as const)(
    "작업자가 예약한 %s 는 거절하고 건드리지 않는다",
    async (kind) => {
      const { t, author, projectId, register, file } = await setUp();
      const fileId = await t.run(
        async ({ db }) =>
          await db.insert("files", {
            ownerId: author.id,
            projectId,
            kind,
            pathname: "files/book.epub",
            contentType: "application/epub+zip",
            byteSize: 1,
            uploadExpiresAt: NOW + HOUR,
            state: { kind: "reserved" },
          }),
      );

      await expect(register(fileId)).rejects.toMatchObject(notFound);

      expect((await file(fileId))?.state.kind).toBe("reserved");
    },
  );
});

describe("assets.getUrls", () => {
  it("받은 순서대로 15분 동안만 읽히는 주소를 준다", async () => {
    const { store, author, blob } = await setUp();
    const image = await store("image", "image/png", png);
    const font = await store("font", "font/woff2", woff2);

    const urls = await author.as.action(api.assets.getUrls, { assetIds: [font, image] });

    vi.setSystemTime(NOW + 15 * MINUTE - 1000);
    expect(urls.map(blob.download)).toEqual([woff2, png]);
    vi.setSystemTime(NOW + 15 * MINUTE + 1000);
    for (const url of urls) {
      expect(() => blob.download(url)).toThrow();
    }
  });

  it("100개를 받아도 signGets 는 한 번만 부르고, 101개는 거절한다", async () => {
    const { store, author, blob } = await setUp();
    const assetId = await store("image", "image/png", png);
    const many = (length: number) => Array.from({ length }, () => assetId);

    const urls = await author.as.action(api.assets.getUrls, { assetIds: many(100) });
    expect(urls).toHaveLength(100);
    expect(blob.calls.signGets).toBe(1);

    await expect(
      author.as.action(api.assets.getUrls, { assetIds: many(101) }),
    ).rejects.toMatchObject(code("too-many-assets"));
    expect(blob.calls.signGets).toBe(1);
  });

  it("하나라도 남의 것이거나 없으면 서명하지 않고 거절한다", async () => {
    const { t, store, author, stranger, blob } = await setUp();
    const mine = await store("image", "image/png", png);
    const { assets: theirs } = await seedBook(t, stranger.id);
    const request = async () =>
      await author.as.action(api.assets.getUrls, { assetIds: [mine, theirs] });

    await expect(request()).rejects.toMatchObject(notFound);
    await t.run(async ({ db }) => await db.delete("assets", theirs));
    await expect(request()).rejects.toMatchObject(notFound);
    expect(blob.calls.signGets).toBe(0);
  });
});

describe("assets.removeFont", () => {
  it("에셋을 바로 지우고 파일은 1시간 뒤에 지운다", async () => {
    const { t, author, upload, register, asset, file, blob } = await setUp();
    const fileId = await upload("font", "font/woff2", woff2);
    const assetId = await register(fileId);
    // 올리기 주소가 오래전에 죽어 있어야 1시간이 주소의 유예가 아니라 폰트의 유예다.
    const removedAt = NOW + 24 * HOUR;
    vi.setSystemTime(removedAt);

    await author.as.mutation(api.assets.removeFont, { assetId });

    expect(await asset(assetId)).toBeNull();
    expect((await file(fileId))?.state).toMatchObject({
      kind: "deleting",
      nextAttemptAt: expect.closeTo(removedAt + HOUR, -3),
    });
    await expect(
      author.as.action(api.assets.getUrls, { assetIds: [assetId] }),
    ).rejects.toMatchObject(notFound);

    vi.setSystemTime(removedAt + HOUR - 1000);
    await t.mutation(internal.cleanup.files.run, {});
    expect(blob.files.size).toBe(1);
    vi.setSystemTime(removedAt + HOUR + 1000);
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
    expect(blob.files.size).toBe(0);
  });

  it.each([
    ["image", "image/png"],
    ["cover", "image/png"],
  ] as const)("%s 는 거절하고 그대로 둔다", async (kind, contentType) => {
    const { author, upload, register, asset, file } = await setUp();
    const fileId = await upload(kind, contentType, png);
    const assetId = await register(fileId);

    await expect(author.as.mutation(api.assets.removeFont, { assetId })).rejects.toMatchObject(
      code("not-a-font"),
    );

    expect(await asset(assetId)).not.toBeNull();
    expect((await file(fileId))?.state.kind).toBe("stored");
  });
});

describe("접근", () => {
  type Caller = Pick<Awaited<ReturnType<typeof setUp>>["author"]["as"], "action" | "mutation">;

  const callAll = async (
    who: Caller,
    ids: { projectId: Id<"projects">; fileId: Id<"files">; assetId: Id<"assets"> },
  ) => {
    const { projectId, fileId, assetId } = ids;
    return await Promise.allSettled([
      who.action(api.assets.requestUpload, {
        projectId,
        kind: "image",
        contentType: "image/png",
        byteSize: 1,
      }),
      who.action(api.assets.register, { projectId, fileId }),
      who.action(api.assets.getUrls, { assetIds: [assetId] }),
      who.mutation(api.assets.removeFont, { assetId }),
    ]);
  };
  const allRejected = (reason: object) => Array.from({ length: 4 }, () => ({ reason }));

  /** 등록을 기다리는 파일과 등록한 폰트가 있는 프로젝트. */
  const setUpUploads = async () => {
    const world = await setUp();
    const fileId = await world.upload("image", "image/png", png);
    const fontFileId = await world.upload("font", "font/woff2", woff2);
    const assetId = await world.register(fontFileId);
    const { projectId } = world;
    const snapshot = async () => ({
      files: await world.rows("files"),
      assets: await world.rows("assets"),
    });
    return { ...world, ids: { projectId, fileId, assetId }, fontFileId, snapshot };
  };

  it("남의 것과 없는 것에 같은 오류를 내고 아무것도 바꾸지 않는다", async () => {
    const { t, author, stranger, ids, snapshot } = await setUpUploads();
    const before = await snapshot();

    expect(await callAll(stranger.as, ids)).toMatchObject(allRejected(notFound));
    expect(await snapshot()).toEqual(before);

    await t.run(async ({ db }) => {
      await db.delete("files", ids.fileId);
      await db.delete("assets", ids.assetId);
      await db.delete("projects", ids.projectId);
    });
    expect(await callAll(author.as, ids)).toMatchObject(allRejected(notFound));
  });

  it("남의 fileId 를 자기 프로젝트에 등록할 수 없다. 이미 등록된 것도 같다", async () => {
    const { stranger, newProject, ids, fontFileId, snapshot } = await setUpUploads();
    const projectId = await newProject(stranger);
    const before = await snapshot();

    for (const fileId of [ids.fileId, fontFileId]) {
      // biome-ignore lint/performance/noAwaitInLoops: 하나씩 확인한다
      await expect(
        stranger.as.action(api.assets.register, { projectId, fileId }),
      ).rejects.toMatchObject(notFound);
    }

    expect(await snapshot()).toEqual(before);
  });

  it("남의 프로젝트와 거기 등록된 파일을 함께 넘겨도 에셋 id 를 주지 않는다", async () => {
    const { stranger, ids, fontFileId } = await setUpUploads();

    await expect(
      stranger.as.action(api.assets.register, { projectId: ids.projectId, fileId: fontFileId }),
    ).rejects.toMatchObject(notFound);
  });

  it.each<Doc<"projects">["lifecycle"]>([
    { state: "importing" },
    { state: "trashed", deletedAt: 1 },
    { state: "purging" },
  ])("$state 인 자기 프로젝트에도 같은 오류를 낸다", async (lifecycle) => {
    const { t, author, ids } = await setUpUploads();
    await t.run(async ({ db }) => await db.patch("projects", ids.projectId, { lifecycle }));

    expect(await callAll(author.as, ids)).toMatchObject(allRejected(notFound));
  });

  it("로그아웃이면 네 함수 모두 예외다", async () => {
    const { loggedOut, ids } = await setUpUploads();

    expect(await callAll(loggedOut, ids)).toMatchObject(allRejected(unauthenticated));
  });

  it("작가가 받는 값에는 서명한 주소 말고 파일 경로가 없다", async () => {
    const { author, request, register, blob, projectId } = await setUp();
    const { fileId, uploadUrl } = await request({
      kind: "cover",
      contentType: "image/png",
      byteSize: png.length,
    });
    blob.upload(uploadUrl, png);
    const coverAssetId = await register(fileId);
    await author.as.mutation(api.projects.save, { projectId, coverAssetId });
    const urls = await author.as.action(api.assets.getUrls, { assetIds: [coverAssetId] });

    expect([uploadUrl, ...urls]).toEqual([
      expect.stringContaining("signature="),
      expect.stringContaining("signature="),
    ]);
    const others = [
      coverAssetId,
      await author.as.query(api.projects.get, { projectId }),
      await author.as.query(api.projects.list, {}),
    ];
    expect(JSON.stringify(others)).not.toContain("files/");
  });
});
