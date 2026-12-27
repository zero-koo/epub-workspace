import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { deleteFiles } from "../convex/files.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { bytesOf, gif, joined, jpeg, png, pngOf, webp, woff2 } from "./sampleFiles.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 26);

const code = (value: string) => ({ data: { code: value } });
const notFound = code("not-found");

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
  const { t, author, stranger } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });
  const newProject = async () =>
    await author.as.mutation(api.projects.create, { title: "새 책", language: "ko" });
  const projectId = await newProject();

  const requestAll = async (uploads: Declared[]) =>
    await author.as.action(api.assets.requestUploads, { projectId, uploads });
  const request = async (declared: Declared) => (await requestAll([declared]))[0]!;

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
  const registerAll = async (fileIds: Id<"files">[], project = projectId) =>
    await author.as.action(api.assets.register, { projectId: project, fileIds });
  const register = async (fileId: Id<"files">, project = projectId) =>
    (await registerAll([fileId], project))[0]!;
  /** 등록에 성공해야 하는 파일의 에셋 id. */
  const assetOf = async (fileId: Id<"files">) => {
    const result = await register(fileId);
    if ("error" in result) {
      throw new Error(result.error);
    }
    return result.assetId;
  };
  const store = async (kind: UploadKind, contentType: string, bytes: Uint8Array) =>
    await assetOf(await upload(kind, contentType, bytes));

  const file = async (fileId: Id<"files">) =>
    await t.run(async ({ db }) => await db.get("files", fileId));
  const asset = async (assetId: Id<"assets">) =>
    await t.run(async ({ db }) => await db.get("assets", assetId));
  const rows = async (table: "files" | "assets") =>
    await t.run(async ({ db }) => await db.query(table).take(200));
  const usage = async () =>
    (await t.run(async ({ db }) => await db.query("ownerUsage").take(1)))[0]?.fileBytes ?? 0;

  return {
    ...{ t, author, stranger, blob, projectId, newProject },
    ...{ requestAll, request, upload, registerAll, register, assetOf, store },
    ...{ file, asset, rows, usage },
  };
}

describe("assets.requestUploads", () => {
  it("파일마다 자기 파일에만 듣는 주소를 받은 순서대로 준다", async () => {
    const { requestAll, file, blob, usage } = await setUp();
    const uploads = [
      { kind: "image", contentType: "image/png", byteSize: 100 },
      { kind: "font", contentType: "font/woff2", byteSize: 200 },
      { kind: "cover", contentType: "image/jpeg", byteSize: 300 },
    ] as const;

    const reserved = await requestAll([...uploads]);

    const files = await Promise.all(reserved.map(async ({ fileId }) => await file(fileId)));
    expect(files).toMatchObject(uploads);
    for (const [index, { uploadUrl }] of reserved.entries()) {
      blob.upload(uploadUrl, new Uint8Array(uploads[index]!.byteSize));
      expect([...blob.files.keys()]).toHaveLength(index + 1);
      expect(blob.files.has(files[index]!.pathname)).toBe(true);
    }
    expect(await usage()).toBe(600);
  });

  it.each([
    ["형식", { contentType: "text/html" }, "file-type-not-allowed"],
    ["종류별 크기", { byteSize: 10_000_001 }, "file-too-large"],
    ["크기의 값", { byteSize: 0 }, "invalid-file-size"],
  ])("하나라도 %s 이 규칙에 어긋나면 아무것도 예약하지 않는다", async (...[, wrong, reason]) => {
    const { requestAll, rows, usage } = await setUp();
    const good = { kind: "image", contentType: "image/png", byteSize: 1 } as const;

    await expect(requestAll([good, { ...good, ...wrong }, good])).rejects.toMatchObject(
      code(reason),
    );

    expect(await rows("files")).toEqual([]);
    expect(await usage()).toBe(0);
  });

  it("하나씩은 되지만 더하면 저장 한도를 넘는 묶음은 아무것도 예약하지 않는다", async () => {
    const { t, author, requestAll, rows, usage } = await setUp();
    const nearlyFull = 5_000_000_000 - 15;
    await t.run(async ({ db }) => {
      await db.insert("ownerUsage", { ownerId: author.id, fileBytes: nearlyFull });
    });
    const ten = { kind: "image", contentType: "image/png", byteSize: 10 } as const;

    await expect(requestAll([ten, ten])).rejects.toMatchObject(code("file-quota-exceeded"));
    expect(await rows("files")).toEqual([]);
    expect(await usage()).toBe(nearlyFull);

    await requestAll([ten]);
    expect(await usage()).toBe(nearlyFull + 10);
  });

  it("50개까지 받고 51개는 예약하지 않고 거절한다", async () => {
    const { requestAll, rows } = await setUp();
    const many = (length: number) =>
      Array.from({ length }, () => ({
        ...{ kind: "image" as const, contentType: "image/png", byteSize: 1 },
      }));

    await expect(requestAll(many(51))).rejects.toMatchObject(code("too-many-files"));
    expect(await rows("files")).toEqual([]);

    expect(await requestAll(many(50))).toHaveLength(50);
  });

  it.each([
    ["image", "image/png", 10_000_000],
    ["image", "image/jpeg", 10_000_000],
    ["image", "image/webp", 10_000_000],
    ["image", "image/gif", 10_000_000],
    ["image", "image/svg+xml", 10_000_000],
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
  it("섞인 결과를 받은 순서대로 주고, 하나가 걸려도 나머지는 등록한다", async () => {
    const { request, upload, registerAll, assetOf, file, asset, rows } = await setUp();
    const done = await upload("image", "image/png", png);
    const doneAsset = await assetOf(done);
    const declared = { kind: "image", contentType: "image/png", byteSize: png.length } as const;
    const missing = (await request(declared)).fileId;
    const bad = await upload("image", "image/png", gif);
    const font = await upload("font", "font/woff2", woff2);
    const image = await upload("image", "image/jpeg", jpeg);

    const results = await registerAll([missing, font, bad, done, image]);

    expect(results).toEqual([
      { error: "file-not-uploaded" },
      { assetId: expect.any(String) },
      { error: "file-type-mismatch" },
      { assetId: doneAsset },
      { assetId: expect.any(String) },
    ]);
    const assets = await Promise.all(
      results.flatMap((result) => ("assetId" in result ? [asset(result.assetId)] : [])),
    );
    expect(assets.map((each) => each?.fileId)).toEqual([font, done, image]);
    const states = await Promise.all(
      [missing, bad].map(async (id) => (await file(id))?.state.kind),
    );
    expect(states).toEqual(["reserved", "deleting"]);
    expect(await rows("assets")).toHaveLength(3);
  });

  it("신고보다 작은 파일을 여럿 등록하면 남는 만큼을 모두 사용량에서 돌려받는다", async () => {
    const { upload, registerAll, usage } = await setUp();
    const fileIds = [
      await upload("image", "image/png", png, 1000),
      await upload("image", "image/png", png, 2000),
      await upload("font", "font/woff2", woff2, 3000),
    ];
    expect(await usage()).toBe(6000);

    await registerAll(fileIds);

    expect(await usage()).toBe(png.length * 2 + woff2.length);
  });

  it("같은 파일이 두 번 있으면 아무것도 등록하지 않는다", async () => {
    const { upload, registerAll, file, rows } = await setUp();
    const twice = await upload("image", "image/png", png);
    const other = await upload("image", "image/png", png);

    await expect(registerAll([twice, other, twice])).rejects.toMatchObject(code("file-repeated"));

    expect(await rows("assets")).toEqual([]);
    expect((await file(other))?.state.kind).toBe("reserved");
  });

  it("확인에 걸릴 파일도 두 번 있으면 거절하고 지우지 않는다", async () => {
    const { upload, registerAll, file } = await setUp();
    const bad = await upload("image", "image/png", gif);

    await expect(registerAll([bad, bad])).rejects.toMatchObject(code("file-repeated"));

    expect((await file(bad))?.state.kind).toBe("reserved");
  });

  it("빈 목록에도 남의 프로젝트는 거절한다", async () => {
    const { registerAll, stranger, projectId } = await setUp();

    expect(await registerAll([])).toEqual([]);
    await expect(
      stranger.as.action(api.assets.register, { projectId, fileIds: [] }),
    ).rejects.toMatchObject(notFound);
  });

  it("50개까지 받고 51개는 거절한다", async () => {
    const { requestAll, registerAll, blob } = await setUp();
    const uploads = Array.from({ length: 50 }, () => ({
      ...{ kind: "image" as const, contentType: "image/png", byteSize: png.length },
    }));
    const reserved = await requestAll(uploads);
    for (const { uploadUrl } of reserved) {
      blob.upload(uploadUrl, png);
    }
    const fileIds = reserved.map(({ fileId }) => fileId);

    await expect(registerAll([...fileIds, fileIds[0]!])).rejects.toMatchObject(
      code("too-many-files"),
    );

    const results = await registerAll(fileIds);
    expect(results.filter((result) => "assetId" in result)).toHaveLength(50);
  });

  it.each([
    ["image", "image/png", png],
    ["image", "image/jpeg", jpeg],
    ["image", "image/webp", webp],
    ["image", "image/gif", gif],
    ["cover", "image/png", png],
  ] as const)("%s(%s) 는 orphanedAt 이 찍힌 에셋이 된다", async (...[kind, contentType, bytes]) => {
    const { upload, assetOf, asset, file, projectId } = await setUp();
    const fileId = await upload(kind, contentType, bytes);

    const assetId = await assetOf(fileId);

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
    const { upload, assetOf, asset, author, projectId } = await setUp();
    const fileId = await upload("image", "image/gif", gif);

    const asCover = { projectId, fileIds: [fileId], kind: "cover" };
    await expect(author.as.action(api.assets.register, asCover)).rejects.toThrow();

    const coverAssetId = await assetOf(fileId);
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

      expect(await register(fileId)).toEqual({ error: reason });

      expect((await file(fileId))?.state.kind).toBe("deleting");
      expect(await rows("assets")).toEqual([]);
      expect(await register(fileId)).toEqual({ error: "file-not-reserved" });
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

    expect(await register(fileId)).toEqual({ error: "image-size-unknown" });
  });

  it("빈 파일은 거절하고 지운다", async () => {
    const { upload, register, file } = await setUp();
    const fileId = await upload("image", "image/png", new Uint8Array(), 1);

    expect(await register(fileId)).toEqual({ error: "file-empty" });

    expect((await file(fileId))?.state.kind).toBe("deleting");
  });

  it("Blob 이 크기 제한을 놓쳐 신고보다 큰 파일도 거절하고 지운다", async () => {
    const { upload, register, file, blob } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const { pathname } = (await file(fileId))!;
    blob.files.set(pathname, { bytes: joined(png, new Uint8Array(1)), etag: "bigger" });

    expect(await register(fileId)).toEqual({ error: "file-too-large" });

    expect((await file(fileId))?.state.kind).toBe("deleting");
  });

  it("거절한 파일은 Blob 에서도 지워지고 사용량이 돌아온다", async () => {
    const { t, upload, register, blob, rows, usage } = await setUp();
    const fileId = await upload("image", "image/png", gif);
    expect(await register(fileId)).toEqual({ error: "file-type-mismatch" });
    expect(blob.files.size).toBe(1);

    vi.setSystemTime(NOW + 10 * MINUTE + HOUR + 1000);
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));

    expect(blob.files.size).toBe(0);
    expect(await rows("files")).toEqual([]);
    expect(await usage()).toBe(0);
  });

  it("아직 올라오지 않았으면 예약을 남기고, 올린 뒤 다시 부르면 된다", async () => {
    const { request, register, file, blob } = await setUp();
    const { fileId, uploadUrl } = await request({
      kind: "image",
      contentType: "image/png",
      byteSize: png.length,
    });

    expect(await register(fileId)).toEqual({ error: "file-not-uploaded" });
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
    const { upload, assetOf, rows } = await setUp();
    const fileId = await upload("image", "image/png", png);

    const first = await assetOf(fileId);

    expect(await assetOf(fileId)).toBe(first);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("동시에 두 번 등록해도 에셋은 하나다", async () => {
    const { upload, assetOf, rows } = await setUp();
    const fileId = await upload("image", "image/png", png);

    const [first, second] = await Promise.all([assetOf(fileId), assetOf(fileId)]);

    expect(second).toBe(first);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("확인에 걸릴 파일을 동시에 두 번 등록해도 둘 다 같은 이유를 받는다", async () => {
    const { upload, register } = await setUp();
    const fileId = await upload("image", "image/png", gif);

    expect(await Promise.all([register(fileId), register(fileId)])).toEqual([
      { error: "file-type-mismatch" },
      { error: "file-type-mismatch" },
    ]);
  });

  it("확인하는 사이에 다른 등록이 끝났으면 그 에셋의 id 를 준다", async () => {
    const { author, upload, assetOf, rows, projectId } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const first = await assetOf(fileId);

    const head = { byteSize: png.length, etag: "late" };
    const second = await author.as.mutation(internal.assets.finishRegister, {
      projectId,
      files: [{ fileId, checked: { state: "passed", head } }],
    });

    expect(second).toEqual([{ assetId: first }]);
    expect(await rows("assets")).toHaveLength(1);
  });

  it("확인하는 사이에 정리가 파일을 지우기로 했으면 그 파일만 실패한다", async () => {
    const { t, author, upload, file, projectId } = await setUp();
    const late = await upload("image", "image/png", png);
    const inTime = await upload("image", "image/png", png);
    await t.run(async (ctx) => await deleteFiles(ctx, [late]));

    const head = { byteSize: png.length, etag: "etag" };
    const results = await author.as.mutation(internal.assets.finishRegister, {
      projectId,
      files: [late, inTime].map((fileId) => ({
        fileId,
        checked: { state: "passed" as const, head },
      })),
    });

    expect(results).toEqual([{ error: "file-not-reserved" }, { assetId: expect.any(String) }]);
    expect((await file(late))?.state.kind).toBe("deleting");
  });

  it("정화본을 따로 두어 올린 파일의 행이 없어진 에셋도 id 를 준다", async () => {
    const { t, upload, assetOf } = await setUp();
    const fileId = await upload("image", "image/png", png);
    const assetId = await assetOf(fileId);
    await t.run(async ({ db }) => await db.delete("files", fileId));

    expect(await assetOf(fileId)).toBe(assetId);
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

describe("assets.list", () => {
  /** 등록을 마친 본문 이미지. 만든 순서대로 id 를 준다. */
  const addImages = async (
    { t, author, projectId }: Awaited<ReturnType<typeof setUp>>,
    count: number,
  ) =>
    await t.run(async ({ db }) => {
      const image = { projectId, kind: "image", contentType: "image/png" } as const;
      const fileId = await db.insert("files", {
        ...{ ...image, ownerId: author.id, pathname: "files/x.png", byteSize: 1 },
        ...{ uploadExpiresAt: 0, state: { kind: "stored", etag: "x" } },
      });
      const ids: Id<"assets">[] = [];
      for (let index = 0; index < count; index += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: 만든 순서를 본다
        const id = await db.insert("assets", {
          ...{ ...image, fileId, uploadFileId: fileId, orphanedAt: NOW },
        });
        ids.push(id);
      }
      return ids;
    });
  const pageOf = async (
    { author, projectId }: Awaited<ReturnType<typeof setUp>>,
    cursor: string | null = null,
  ) =>
    await author.as.query(api.assets.list, {
      projectId,
      paginationOpts: { numItems: 50, cursor },
    });

  it("이 책의 본문 이미지만 주고 표지와 폰트는 주지 않는다", async () => {
    const world = await setUp();
    const { t, author, store } = world;
    const image = await store("image", "image/png", png);
    await store("cover", "image/png", png);
    await store("font", "font/woff2", woff2);
    await seedBook(t, author.id);

    const { page, isDone } = await pageOf(world);

    expect(page).toEqual([
      { assetId: image, contentType: "image/png", orphanedAt: expect.any(Number) },
    ]);
    expect(isDone).toBe(true);
  });

  it("51장이면 최근 것부터 50장과 한 장, 두 쪽이다", async () => {
    const world = await setUp();
    const ids = await addImages(world, 51);

    const first = await pageOf(world);
    const second = await pageOf(world, first.continueCursor);

    expect([first.page.length, first.isDone]).toEqual([50, false]);
    expect([second.page.length, second.isDone]).toEqual([1, true]);
    expect([...first.page, ...second.page].map(({ assetId }) => assetId)).toEqual(ids.toReversed());
  });

  it("본문에 넣어 저장하면 orphanedAt 이 없어지고, 본문에서 빼면 뺀 때가 있다", async () => {
    const world = await setUp();
    const { author, projectId } = world;
    const [assetId] = await addImages(world, 1);
    const chapterId = await author.as.mutation(api.chapters.create, { projectId, title: "1화" });
    const save = async (baseVersion: number, ...content: object[]) =>
      await author.as.mutation(api.chapters.save, {
        ...{ chapterId, baseVersion },
        doc: JSON.stringify({ type: "doc", content }),
      });

    await save(1, { type: "image", attrs: { src: assetId, alt: "" } });
    expect((await pageOf(world)).page).toEqual([{ assetId, contentType: "image/png" }]);

    vi.setSystemTime(NOW + HOUR);
    await save(2, { type: "paragraph" });
    const { page } = await pageOf(world);
    expect(page).toEqual([{ assetId, contentType: "image/png", orphanedAt: expect.any(Number) }]);
    expect(page[0]!.orphanedAt).toBeGreaterThanOrEqual(NOW + HOUR);
  });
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
    const { t, author, upload, assetOf, asset, file, blob } = await setUp();
    const fileId = await upload("font", "font/woff2", woff2);
    const assetId = await assetOf(fileId);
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
    const { author, upload, assetOf, asset, file } = await setUp();
    const fileId = await upload(kind, contentType, png);
    const assetId = await assetOf(fileId);

    await expect(author.as.mutation(api.assets.removeFont, { assetId })).rejects.toMatchObject(
      code("not-a-font"),
    );

    expect(await asset(assetId)).not.toBeNull();
    expect((await file(fileId))?.state.kind).toBe("stored");
  });
});

describe("파일 경로", () => {
  it("작가가 받는 값에는 서명한 주소 말고 파일 경로가 없다", async () => {
    const { author, request, assetOf, blob, projectId } = await setUp();
    const { fileId, uploadUrl } = await request({
      kind: "cover",
      contentType: "image/png",
      byteSize: png.length,
    });
    blob.upload(uploadUrl, png);
    const coverAssetId = await assetOf(fileId);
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
