import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";

const NOW = Date.UTC(2026, 11, 26);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MAX_IMAGES = 500;

type Kind = Doc<"assets">["kind"];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  // 파일을 Blob 에서 지우는 일은 여기서 보지 않는다. `deleting` 이 되는 것까지만 본다.
  vi.stubEnv("FILE_DELETION_PAUSED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const image = (src: string) => ({ type: "image", attrs: { src, alt: "" } });
/** 이미지를 인용 안에 넣은 본문. 맨 위 노드만 보는 코드는 놓친다. */
const showing = (...sources: string[]) =>
  JSON.stringify({ type: "doc", content: [{ type: "blockquote", content: sources.map(image) }] });

const sorted = (ids: Id<"assets">[]) => ids.toSorted((a, b) => a.localeCompare(b));

async function setUp() {
  const { t, author, stranger } = await twoAuthors();
  const newProject = async (who = author) =>
    await who.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const projectId = await newProject();
  const newChapter = async (project = projectId) =>
    await author.as.mutation(api.chapters.create, { projectId: project, title: "1화" });
  const chapterId = await newChapter();

  /** `assets.finishRegister` 가 남기는 것과 같은 에셋. 이미지와 표지만 `orphanedAt` 을 갖고 태어난다. */
  const addAssets = async (count: number, kind: Kind = "image", project = projectId) =>
    await t.run(async ({ db }) => {
      const { ownerId } = (await db.get("projects", project))!;
      return await Promise.all(
        Array.from({ length: count }, async () => {
          const file = { projectId: project, kind, contentType: "image/png" };
          const fileId = await db.insert("files", {
            ...file,
            ownerId,
            pathname: "files/x.png",
            byteSize: 1,
            uploadExpiresAt: 0,
            state: { kind: "stored", etag: "x" },
          });
          const isImage = kind === "image" || kind === "cover";
          return await db.insert("assets", {
            ...file,
            fileId,
            uploadFileId: fileId,
            ...(isImage && { orphanedAt: Date.now() }),
          });
        }),
      );
    });
  const addAsset = async (kind: Kind = "image", project = projectId) =>
    (await addAssets(1, kind, project))[0]!;

  const currentVersion = async (chapter = chapterId) =>
    await author.as.query(api.chapters.currentVersion, { chapterId: chapter });
  const edit = async (sources: string[], chapter = chapterId) => ({
    chapterId: chapter,
    doc: showing(...sources),
    baseVersion: await currentVersion(chapter),
  });
  const save = async (sources: string[], chapter = chapterId) =>
    await author.as.mutation(api.chapters.save, await edit(sources, chapter));
  const saveManual = async (sources: string[], chapter = chapterId) =>
    await author.as.mutation(api.chapters.saveManual, await edit(sources, chapter));
  const setCover = async (coverAssetId: Id<"assets"> | null) =>
    await author.as.mutation(api.projects.save, { projectId, coverAssetId });

  const rows = async () =>
    await t.run(async ({ db }) => ({
      projects: await db.query("projects").take(10_000),
      revisions: await db.query("projectRevisions").take(10_000),
      versions: await db.query("chapterVersions").take(10_000),
      bodies: await db.query("chapterBodies").take(10_000),
      assets: await db.query("assets").take(10_000),
      refs: await db.query("assetRefs").take(10_000),
      files: await db.query("files").take(10_000),
    }));
  /** `holderId` 가 보이는 에셋. */
  const shownBy = async (holderId: Doc<"assetRefs">["holderId"]) =>
    sorted(
      (await rows()).refs.filter((ref) => ref.holderId === holderId).map(({ assetId }) => assetId),
    );
  const orphanedAt = async (assetId: Id<"assets">) =>
    (await rows()).assets.find(({ _id }) => _id === assetId)?.orphanedAt;
  const versionId = async (version: number, chapter = chapterId) =>
    (await rows()).versions.find((row) => row.chapterId === chapter && row.version === version)!
      ._id;

  const cleanOrphans = async () => {
    await t.mutation(internal.cleanup.orphans.run, {});
  };
  const cleanChapters = async () => {
    await t.mutation(internal.cleanup.chapters.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  /** 남은 에셋. */
  const remaining = async () => (await rows()).assets.map(({ _id }) => _id);

  return {
    ...{ t, author, stranger, projectId, chapterId, newProject, newChapter, addAssets, addAsset },
    ...{ currentVersion, save, saveManual, setCover, rows, shownBy, orphanedAt, versionId },
    ...{ cleanOrphans, cleanChapters, remaining },
  };
}

describe("참조", () => {
  it("저장할 때마다 챕터의 참조가 그 본문의 이미지와 같아진다", async () => {
    const { save, addAsset, chapterId, projectId, shownBy, rows } = await setUp();
    const [a, b, c] = [await addAsset(), await addAsset(), await addAsset("cover")];

    await save([a, b, a]);
    expect(await shownBy(chapterId)).toEqual(sorted([a, b]));
    await save([b, c]);
    expect(await shownBy(chapterId)).toEqual(sorted([b, c]));
    expect((await rows()).refs.every((ref) => ref.projectId === projectId)).toBe(true);
    await save([]);
    expect((await rows()).refs).toEqual([]);
  });

  it("수동 저장한 버전은 자기 참조를 따로 갖고 자동 저장한 버전은 갖지 않는다", async () => {
    const { save, saveManual, addAsset, chapterId, shownBy, versionId, rows } = await setUp();
    const [a, b] = [await addAsset(), await addAsset()];

    await save([a]);
    await saveManual([a, b]);
    await save([b]);

    expect(await shownBy(await versionId(2))).toEqual([]);
    expect(await shownBy(await versionId(3))).toEqual(sorted([a, b]));
    expect(await shownBy(chapterId)).toEqual([b]);
    expect((await rows()).refs).toHaveLength(3);
  });

  it("표지를 넣고 바꾸고 빼면 프로젝트의 참조가 따라간다", async () => {
    const { author, setCover, addAsset, projectId, shownBy, orphanedAt } = await setUp();
    const [a, b] = [await addAsset("cover"), await addAsset("cover")];

    await setCover(a);
    expect(await shownBy(projectId)).toEqual([a]);
    expect(await orphanedAt(a)).toBeUndefined();

    vi.setSystemTime(NOW + DAY);
    await setCover(b);
    expect(await shownBy(projectId)).toEqual([b]);
    expect(await orphanedAt(a)).toBeGreaterThanOrEqual(NOW + DAY);

    await author.as.mutation(api.projects.save, { projectId, title: "제목만 고침" });
    expect(await shownBy(projectId)).toEqual([b]);

    await setCover(null);
    expect(await shownBy(projectId)).toEqual([]);
    expect(await orphanedAt(b)).toBeGreaterThanOrEqual(NOW + DAY);
  });
});

describe("본문의 이미지 확인", () => {
  it.each(["save", "saveManual"] as const)(
    "%s 는 쓸 수 없는 id 를 모두 돌려주고 아무것도 쓰지 않는다",
    async (kind) => {
      const { stranger, newProject, addAsset, t, rows, ...book } = await setUp();
      const own = await addAsset();
      await book.save([own]);
      const theirs = await addAsset("image", await newProject(stranger));
      const elsewhere = await addAsset("image", await newProject());
      const gone = await addAsset();
      await t.run(async ({ db }) => await db.delete("assets", gone));
      const font = await addAsset("font");
      const bad = [theirs, elsewhere, gone, font, "https://example.com/x.png", ""];
      const before = await rows();

      const saved = book[kind]([own, ...bad]);

      await expect(saved).rejects.toMatchObject({ data: { code: "image-not-found", ids: bad } });
      expect(await rows()).toEqual(before);
    },
  );

  it("휴지통에 있는 자기 프로젝트의 이미지도 쓸 수 없다", async () => {
    const { save, addAsset, newProject, t } = await setUp();
    const trashed = await newProject();
    const asset = await addAsset("image", trashed);
    await t.run(async ({ db }) => {
      await db.patch("projects", trashed, { lifecycle: { state: "trashed", deletedAt: NOW } });
    });

    await expect(save([asset])).rejects.toMatchObject({ data: { ids: [asset] } });
  });

  it("오래된 저장은 참조를 바꾸지 않는다", async () => {
    const { author, chapterId, save, addAsset, rows } = await setUp();
    const [a, b] = [await addAsset(), await addAsset()];
    await save([a]);
    const before = await rows();

    const result = await author.as.mutation(api.chapters.save, {
      chapterId,
      doc: showing(b),
      baseVersion: 1,
    });

    expect(result).toEqual({ stale: true, version: 2 });
    expect(await rows()).toEqual(before);
  });
});

describe("orphanedAt", () => {
  it("마지막 참조가 사라질 때 찍히고 다시 쓰이면 지워진다", async () => {
    const { save, newChapter, addAsset, orphanedAt } = await setUp();
    const asset = await addAsset();
    const other = await newChapter();
    await save([asset]);
    await save([asset], other);
    expect(await orphanedAt(asset)).toBeUndefined();

    await save([]);
    expect(await orphanedAt(asset)).toBeUndefined();

    vi.setSystemTime(NOW + DAY);
    await save([], other);
    const stamped = await orphanedAt(asset);
    expect(stamped).toBeGreaterThanOrEqual(NOW + DAY);
    expect(stamped).toBeLessThan(NOW + DAY + 1000);

    await save([asset]);
    expect(await orphanedAt(asset)).toBeUndefined();
  });

  it("표지로도 쓰는 이미지는 본문에서 빠져도 고아가 아니다", async () => {
    const { save, setCover, addAsset, orphanedAt } = await setUp();
    const cover = await addAsset("cover");
    await setCover(cover);
    await save([cover]);

    await save([]);

    expect(await orphanedAt(cover)).toBeUndefined();
  });
});

describe("고아 이미지 정리", () => {
  it("고아가 된 지 30일이 되기 전에는 남고, 되면 에셋을 지우고 파일을 deleting 으로 바꾼다", async () => {
    const { save, addAsset, cleanOrphans, remaining, rows, orphanedAt } = await setUp();
    const [removed, never, used] = [await addAsset(), await addAsset(), await addAsset()];
    await save([removed, used]);
    vi.setSystemTime(NOW + 10 * DAY);
    await save([used]);
    const since = (await orphanedAt(removed))!;
    const fileOf = Object.fromEntries((await rows()).assets.map((row) => [row._id, row.fileId]));
    const deleting = async () =>
      (await rows()).files.filter(({ state }) => state.kind === "deleting").map(({ _id }) => _id);

    vi.setSystemTime(NOW + 30 * DAY - 1);
    await cleanOrphans();
    expect(await remaining()).toEqual([removed, never, used]);
    expect(await deleting()).toEqual([]);

    // 한 번도 쓰지 않은 이미지는 등록한 때부터 센다.
    vi.setSystemTime(NOW + 31 * DAY);
    await cleanOrphans();
    expect(await remaining()).toEqual([removed, used]);
    expect(await deleting()).toEqual([fileOf[never]]);

    vi.setSystemTime(since + 30 * DAY - 1);
    await cleanOrphans();
    expect(await remaining()).toEqual([removed, used]);

    vi.setSystemTime(since + 30 * DAY);
    await cleanOrphans();
    expect(await remaining()).toEqual([used]);
    expect(await deleting()).toEqual([fileOf[removed], fileOf[never]]);
  });

  it("쓰지 않는 폰트, 원본 EPUB, 내보낸 EPUB 은 아무리 오래되어도 남는다", async () => {
    const { addAsset, cleanOrphans, remaining, rows } = await setUp();
    const kept = [
      await addAsset("font"),
      await addAsset("source-epub"),
      await addAsset("export-epub"),
    ];
    await addAsset("image");
    vi.setSystemTime(NOW + 1000 * DAY);

    await cleanOrphans();

    expect(await remaining()).toEqual(kept);
    expect((await rows()).files.filter(({ state }) => state.kind === "stored")).toHaveLength(3);
  });

  it("한 번에 100개씩 남은 것이 없을 때까지 지운다", async () => {
    const { t, addAssets, cleanOrphans, remaining } = await setUp();
    await addAssets(205);
    vi.setSystemTime(NOW + 31 * DAY);

    await cleanOrphans();
    expect(await remaining()).toHaveLength(105);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await remaining()).toEqual([]);
  });

  it("orphanedAt 이 잘못 남아 있어도 참조가 있으면 지우지 않고 바로잡는다", async () => {
    const { t, save, addAsset, cleanOrphans, orphanedAt, rows } = await setUp();
    const asset = await addAsset();
    await save([asset]);
    await t.run(async ({ db }) => await db.patch("assets", asset, { orphanedAt: NOW }));
    vi.setSystemTime(NOW + 31 * DAY);

    await cleanOrphans();

    const { assets, files } = await rows();
    expect(assets.map(({ _id }) => _id)).toEqual([asset]);
    expect(files[0]!.state.kind).toBe("stored");
    expect(await orphanedAt(asset)).toBeUndefined();
  });

  it("30일이 지난 이미지를 저장이 먼저 다시 쓰면 정리가 남긴다", async () => {
    const { save, addAsset, cleanOrphans, remaining, rows } = await setUp();
    const asset = await addAsset();
    vi.setSystemTime(NOW + 31 * DAY);

    await save([asset]);
    await cleanOrphans();

    expect(await remaining()).toEqual([asset]);
    expect((await rows()).files[0]!.state.kind).toBe("stored");
  });

  it("정리가 먼저 지운 이미지를 쓰는 저장은 그 id 를 돌려주고 아무것도 쓰지 않는다", async () => {
    const { save, addAsset, cleanOrphans, rows } = await setUp();
    const asset = await addAsset();
    vi.setSystemTime(NOW + 31 * DAY);

    await cleanOrphans();
    const before = await rows();

    await expect(save([asset])).rejects.toMatchObject({
      data: { code: "image-not-found", ids: [asset] },
    });
    expect(await rows()).toEqual(before);
  });
});

describe("버전에 든 이미지", () => {
  it.each(["manual", "import", "pre-import-overwrite"] as const)(
    "%s 버전에 든 이미지는 본문에서 빠져도 남고, 챕터를 지우면 1시간 뒤 참조가 없어진다",
    async (source) => {
      const { t, author, chapterId, versionId, save, saveManual, addAsset, ...book } =
        await setUp();
      const asset = await addAsset();
      await saveManual([asset]);
      // 가져오기는 아직 없다. 참조를 적는 길은 같고 출처만 다르다.
      const version = await versionId(2);
      await t.run(async ({ db }) => await db.patch("chapterVersions", version, { source }));
      await save([]);

      vi.setSystemTime(NOW + 60 * DAY);
      await book.cleanOrphans();
      expect(await book.remaining()).toEqual([asset]);

      await author.as.mutation(api.chapters.remove, { chapterId });
      vi.setSystemTime(NOW + 60 * DAY + HOUR - 1);
      await book.cleanChapters();
      expect(await book.shownBy(version)).toEqual([asset]);

      vi.setSystemTime(NOW + 60 * DAY + 2 * HOUR);
      await book.cleanChapters();
      expect((await book.rows()).refs).toEqual([]);
      expect(await book.orphanedAt(asset)).toBeGreaterThanOrEqual(NOW + 60 * DAY + 2 * HOUR);
    },
  );

  it("챕터를 지우면 현재 본문의 참조는 바로 없어진다", async () => {
    const { author, chapterId, save, addAsset, rows, orphanedAt } = await setUp();
    const asset = await addAsset();
    await save([asset]);

    await author.as.mutation(api.chapters.remove, { chapterId });

    expect((await rows()).refs).toEqual([]);
    expect(await orphanedAt(asset)).toBeGreaterThanOrEqual(NOW);
  });

  it("영구 삭제가 에셋을 먼저 지웠어도 챕터 정리가 끝난다", async () => {
    const { t, author, chapterId, saveManual, addAsset, cleanChapters, rows } = await setUp();
    const asset = await addAsset();
    await saveManual([asset]);
    await author.as.mutation(api.chapters.remove, { chapterId });
    await t.run(async ({ db }) => await db.delete("assets", asset));
    vi.setSystemTime(NOW + 2 * HOUR);

    await cleanChapters();

    expect(await rows()).toMatchObject({ versions: [], bodies: [], refs: [] });
  });
});

describe("이미지가 매우 많은 본문", () => {
  // Convex 의 트랜잭션 한도(docs/adr/0018).
  const limits = {
    bytesRead: 16 * 1024 * 1024,
    bytesWritten: 16 * 1024 * 1024,
    databaseQueries: 4096,
    documentsRead: 32_000,
    documentsWritten: 16_000,
  };

  it("상한까지 찬 본문의 이미지를 모두 바꾸는 수동 저장도 한 트랜잭션의 한도 안에 든다", async () => {
    const { author, chapterId, save, addAssets, currentVersion, shownBy } = await setUp();
    await save(await addAssets(MAX_IMAGES));
    const next = await addAssets(MAX_IMAGES);
    const edit = {
      chapterId,
      doc: showing(...next),
      baseVersion: await currentVersion(),
    };

    await author.as.run(
      async (ctx) =>
        await ctx.runMutation(api.chapters.saveManual, edit, { transactionLimits: limits }),
    );

    expect(await shownBy(chapterId)).toEqual(sorted(next));
  });

  it("상한을 넘으면 거절하고, 같은 이미지를 되풀이한 것은 한 장으로 센다", async () => {
    const { save, addAssets, rows } = await setUp();
    const assets = await addAssets(MAX_IMAGES + 1);
    const before = await rows();

    await expect(save(assets)).rejects.toMatchObject({ data: { code: "too-many-images" } });
    expect(await rows()).toEqual(before);

    await save([...assets.slice(1), ...assets.slice(1)]);
  });

  it("상한까지 찬 버전이 여럿인 챕터도 한도 안에서 나눠 지우고, 버전보다 참조를 먼저 지운다", async () => {
    const { t, author, chapterId, saveManual, addAssets, rows } = await setUp();
    const assets = await addAssets(MAX_IMAGES);
    for (let count = 0; count < 12; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 저장은 앞 저장의 버전을 이어받아 차례로 해야 한다
      await saveManual(assets);
    }
    await author.as.mutation(api.chapters.remove, { chapterId });
    vi.setSystemTime(NOW + 2 * HOUR);

    const purges = async () =>
      await t.run(async ({ db }) => await db.query("chapterPurges").take(10_000));
    let runs = 0;
    do {
      // biome-ignore lint/performance/noAwaitInLoops: 실행마다 앞 실행이 남긴 것을 이어서 지운다
      await t.run(
        async (ctx) =>
          await ctx.runMutation(internal.cleanup.chapters.run, {}, { transactionLimits: limits }),
      );
      runs += 1;
      const { versions, refs } = await rows();
      const versionIds = new Set<string>(versions.map(({ _id }) => _id));
      expect(refs.filter(({ holderId }) => !versionIds.has(holderId))).toEqual([]);
      expect(runs).toBeLessThan(50);
    } while ((await purges()).length > 0);

    const { versions, bodies, refs, assets: left } = await rows();
    expect([versions, bodies, refs]).toEqual([[], [], []]);
    expect(left.every(({ orphanedAt }) => orphanedAt !== undefined)).toBe(true);
  });
});
