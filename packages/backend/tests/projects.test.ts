import { BASIC_STYLE, PAPER_BOOK_STYLE, WEB_NOVEL_STYLE } from "@epub/epub/book-style";
import { getDocumentSize } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { seedBook, twoAuthors } from "./fixtures.js";

const NOW = Date.UTC(2026, 11, 26);
const LIMIT = 20;
const draft = { title: "새 책", language: "ko" };

const limitReached = { data: { code: "project-limit-reached" } };
const invalidCover = { data: { code: "invalid-cover" } };

type Backend = Awaited<ReturnType<typeof twoAuthors>>["t"];
type Author = Awaited<ReturnType<typeof twoAuthors>>["author"];
type Progress = Doc<"imports">["progress"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const revisionsOf = async (t: Backend, projectId: Id<"projects">) =>
  await t.run(async ({ db }) => {
    const rows = await db
      .query("projectRevisions")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(2);
    return rows.map(({ projectVersion, updatedAt }) => ({ projectVersion, updatedAt }));
  });

const addProjects = async (
  t: Backend,
  ownerId: Id<"users">,
  count: number,
  lifecycle: Doc<"projects">["lifecycle"] = { state: "active" },
) =>
  await t.run(
    async ({ db }) =>
      await Promise.all(
        Array.from({ length: count }, () =>
          db.insert("projects", {
            ...draft,
            ownerId,
            metadata: { subjects: [], contributors: [] },
            lifecycle,
          }),
        ),
      ),
  );

const addImport = async (t: Backend, ownerId: Id<"users">, progress: Progress) =>
  await t.run(
    async ({ db }) =>
      await db.insert("imports", {
        ownerId,
        requestKey: "key",
        progress,
        warnings: [],
        omittedWarnings: 0,
      }),
  );

const addAsset = async (t: Backend, projectId: Id<"projects">, kind: Doc<"assets">["kind"]) =>
  await t.run(async ({ db }) => {
    const project = await db.get("projects", projectId);
    const fileId = await db.insert("files", {
      ownerId: project!.ownerId,
      projectId,
      kind,
      pathname: "files/cover.png",
      contentType: "image/png",
      byteSize: 1,
      uploadExpiresAt: 0,
      state: { kind: "stored", etag: "cover" },
    });
    return await db.insert("assets", {
      projectId,
      kind,
      fileId,
      uploadFileId: fileId,
      contentType: "image/png",
    });
  });

async function setUp() {
  const { t, author } = await twoAuthors();
  const projectId = await author.as.mutation(api.projects.create, draft);
  vi.setSystemTime(NOW + 1000);
  return { t, author, projectId };
}

describe("projects.create", () => {
  it("활성 프로젝트와 projectRevisions 행 하나를 만든다", async () => {
    const { t, author } = await twoAuthors();

    const projectId = await author.as.mutation(api.projects.create, draft);

    expect(await author.as.query(api.projects.get, { projectId })).toMatchObject({
      ...draft,
      ownerId: author.id,
      metadata: { subjects: [], contributors: [] },
      style: WEB_NOVEL_STYLE,
      lifecycle: { state: "active" },
    });
    const [revision, ...rest] = await revisionsOf(t, projectId);
    expect(rest).toEqual([]);
    expect(revision!.projectVersion).toBe(1);
    expect(revision!.updatedAt).toBeGreaterThanOrEqual(NOW);
  });

  it("활성 프로젝트가 20이면 거절하고 아무것도 만들지 않는다", async () => {
    const { t, author, stranger } = await twoAuthors();
    await addProjects(t, author.id, LIMIT - 1);
    await author.as.mutation(api.projects.create, draft);

    await expect(author.as.mutation(api.projects.create, draft)).rejects.toMatchObject(
      limitReached,
    );

    expect(await author.as.query(api.projects.list, {})).toHaveLength(LIMIT);
    await stranger.as.mutation(api.projects.create, draft);
  });

  it.each<Progress>([
    { status: "awaiting-upload" },
    { status: "pending", deadlineAt: 0 },
    { status: "parsing", deadlineAt: 0 },
    { status: "persisting", deadlineAt: 0 },
  ])("진행 중인 가져오기($status)도 하나로 센다", async (progress) => {
    const { t, author } = await twoAuthors();
    await addProjects(t, author.id, LIMIT - 2);
    await addImport(t, author.id, progress);
    // 가져오는 중인 프로젝트는 그 가져오기와 겹쳐 세지 않는다.
    await addProjects(t, author.id, 1, { state: "importing" });

    await author.as.mutation(api.projects.create, draft);
    await expect(author.as.mutation(api.projects.create, draft)).rejects.toMatchObject(
      limitReached,
    );
  });

  it("휴지통, 영구 삭제 중, 끝난 가져오기, 남의 가져오기는 세지 않는다", async () => {
    const { t, author, stranger } = await twoAuthors();
    await addProjects(t, author.id, LIMIT - 1);
    await addProjects(t, author.id, 1, { state: "trashed", deletedAt: 1 });
    await addProjects(t, author.id, 1, { state: "purging" });
    const done = await addImport(t, author.id, { status: "done", finishedAt: 0 });
    await addImport(t, author.id, { status: "failed", finishedAt: 0, error: "x" });
    await addImport(t, author.id, { status: "duplicate", finishedAt: 0, duplicateOf: done });
    await addImport(t, stranger.id, { status: "awaiting-upload" });

    await author.as.mutation(api.projects.create, draft);

    expect(await author.as.query(api.projects.list, {})).toHaveLength(LIMIT);
  });
});

describe("projects.list", () => {
  it("자기 활성 프로젝트만 최근에 만든 것부터 준다", async () => {
    const { t, author, stranger } = await twoAuthors();
    const first = await seedBook(t, author.id);
    vi.setSystemTime(NOW + 1000);
    const second = await seedBook(t, author.id);
    await seedBook(t, author.id, { state: "importing" });
    await seedBook(t, author.id, { state: "trashed", deletedAt: 1 });
    await seedBook(t, author.id, { state: "purging" });
    const theirs = await seedBook(t, stranger.id);
    const idsFor = async (who: Author) =>
      (await who.as.query(api.projects.list, {})).map(({ _id }) => _id);

    expect(await idsFor(author)).toEqual([second.projects, first.projects]);
    expect(await idsFor(stranger)).toEqual([theirs.projects]);
  });
});

describe("책 스타일", () => {
  it("스타일이 생기기 전의 책에 저장하면 고른 값이 그대로 남고 projectVersion 이 오른다", async () => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);
    const before = await author.as.query(api.projects.get, { projectId });
    expect(before).not.toHaveProperty("style");
    const [{ projectVersion } = { projectVersion: 0 }] = await revisionsOf(t, projectId);

    await author.as.mutation(api.projects.save, { projectId, style: PAPER_BOOK_STYLE });
    await author.as.mutation(api.projects.save, { projectId, style: PAPER_BOOK_STYLE });

    expect(await author.as.query(api.projects.get, { projectId })).toEqual({
      ...before,
      style: PAPER_BOOK_STYLE,
    });
    expect(await revisionsOf(t, projectId)).toMatchObject([{ projectVersion: projectVersion + 1 }]);
  });

  it.each([
    ["줄 간격", { ...BASIC_STYLE, body: { ...BASIC_STYLE.body, lineHeight: 2.5 } }],
    ["문단 간격", { ...BASIC_STYLE, body: { ...BASIC_STYLE.body, paragraphGap: -1 } }],
    ["들여쓰기", { ...BASIC_STYLE, body: { ...BASIC_STYLE.body, indent: Number.NaN } }],
    ["제목 크기", { ...BASIC_STYLE, title: { ...BASIC_STYLE.title, size: 100 } }],
    ["제목 위 여백", { ...BASIC_STYLE, title: { ...BASIC_STYLE.title, spaceAbove: 7 } }],
    ["장면 전환", { ...BASIC_STYLE, sceneBreak: "x; }" as "line" }],
  ])("범위를 벗어난 %s 은 거절하고 그대로 둔다", async (_, style) => {
    const { author, projectId } = await setUp();
    await expect(
      author.as.mutation(api.projects.save, { projectId, title: "고친 제목", style }),
    ).rejects.toMatchObject({ data: { code: "invalid-arguments" } });
    expect(await author.as.query(api.projects.get, { projectId })).toMatchObject({
      ...draft,
      style: WEB_NOVEL_STYLE,
    });
  });
});

describe("projects.save", () => {
  const metadata = {
    author: "제로",
    subjects: ["판타지"],
    contributors: [{ name: "가나", role: "ill" }],
  };

  it.each([{ title: "고친 제목" }, { language: "ja" }, { metadata }])(
    "%o 를 고치면 그것만 바뀌고 projectVersion 이 1 오른다",
    async (edit) => {
      const { t, author, projectId } = await setUp();
      const before = await author.as.query(api.projects.get, { projectId });

      await author.as.mutation(api.projects.save, { projectId, ...edit });

      expect(await author.as.query(api.projects.get, { projectId })).toEqual({
        ...before,
        ...edit,
      });
      const [revision, ...rest] = await revisionsOf(t, projectId);
      expect(rest).toEqual([]);
      expect(revision!.projectVersion).toBe(2);
      expect(revision!.updatedAt).toBeGreaterThanOrEqual(NOW + 1000);
    },
  );

  it("여러 필드를 함께 고쳐도 1만 오른다", async () => {
    const { t, author, projectId } = await setUp();

    await author.as.mutation(api.projects.save, { projectId, title: "고친 제목", metadata });

    expect(await revisionsOf(t, projectId)).toMatchObject([{ projectVersion: 2 }]);
  });

  it("바뀐 것이 없으면 projectVersion 과 updatedAt 이 그대로다", async () => {
    const { t, author, projectId } = await setUp();
    await author.as.mutation(api.projects.save, { projectId, metadata });
    const before = await revisionsOf(t, projectId);
    vi.setSystemTime(NOW + 2000);

    await author.as.mutation(api.projects.save, { projectId });
    await author.as.mutation(api.projects.save, { projectId, coverAssetId: null });
    await author.as.mutation(api.projects.save, {
      projectId,
      ...draft,
      metadata: {
        contributors: [{ role: "ill", name: "가나" }],
        subjects: ["판타지"],
        author: "제로",
      },
    });

    expect(await revisionsOf(t, projectId)).toEqual(before);
  });

  it("표지를 넣고 빼면 그때마다 1 오른다", async () => {
    const { t, author, projectId } = await setUp();
    const coverAssetId = await addAsset(t, projectId, "cover");
    const cover = async () => (await author.as.query(api.projects.get, { projectId })).coverAssetId;

    await author.as.mutation(api.projects.save, { projectId, coverAssetId });
    await author.as.mutation(api.projects.save, { projectId, coverAssetId });
    expect(await cover()).toBe(coverAssetId);
    expect(await revisionsOf(t, projectId)).toMatchObject([{ projectVersion: 2 }]);

    await author.as.mutation(api.projects.save, { projectId, coverAssetId: null });
    expect(await cover()).toBeUndefined();
    expect(await revisionsOf(t, projectId)).toMatchObject([{ projectVersion: 3 }]);
  });

  it.each([
    { kind: "image", from: "이 프로젝트" },
    { kind: "cover", from: "다른 프로젝트" },
  ] as const)(
    "$from 의 $kind 에셋을 표지로 넣으면 거절하고 아무것도 고치지 않는다",
    async ({ kind, from }) => {
      const { t, author, projectId } = await setUp();
      const other = await author.as.mutation(api.projects.create, draft);
      const coverAssetId = await addAsset(t, from === "이 프로젝트" ? projectId : other, kind);
      const read = async () => ({
        project: await author.as.query(api.projects.get, { projectId }),
        revisions: await revisionsOf(t, projectId),
      });
      const before = await read();

      await expect(
        author.as.mutation(api.projects.save, { projectId, title: "고친 제목", coverAssetId }),
      ).rejects.toMatchObject(invalidCover);

      expect(await read()).toEqual(before);
    },
  );
});

describe("표지의 색", () => {
  async function withCover() {
    const world = await setUp();
    const { t, author, projectId } = world;
    const read = async () => await author.as.query(api.projects.get, { projectId });
    const addCover = async () => await addAsset(t, projectId, "cover");
    return { ...world, read, addCover };
  }

  it("표지와 함께 적히고, 표지를 바꾸거나 빼면 앞 표지의 색이 남지 않는다", async () => {
    const { author, projectId, read, addCover } = await withCover();
    const [first, second] = [await addCover(), await addCover()];
    const save = async (edit: object) =>
      await author.as.mutation(api.projects.save, { projectId, ...edit });

    await save({ coverAssetId: first, coverColor: "teal" });
    expect(await read()).toMatchObject({ coverAssetId: first, coverColor: "teal" });
    await save({ title: "고친 제목" });
    await save({ coverAssetId: first });
    expect(await read()).toMatchObject({ title: "고친 제목", coverColor: "teal" });

    await save({ coverAssetId: second });
    expect(await read()).toMatchObject({ coverAssetId: second });
    expect(await read()).not.toHaveProperty("coverColor");

    await save({ coverAssetId: first, coverColor: "rose" });
    await save({ coverAssetId: null, coverColor: "blue" });
    expect(await read()).not.toHaveProperty("coverAssetId");
    expect(await read()).not.toHaveProperty("coverColor");
  });

  it("색이 없던 표지에 나중에 적어도 projectVersion 이 오르지 않고, 적힌 색은 바뀌지 않는다", async () => {
    const { t, author, projectId, read, addCover } = await withCover();
    const coverAssetId = await addCover();
    await author.as.mutation(api.projects.save, { projectId, coverAssetId });
    const before = await revisionsOf(t, projectId);

    for (const coverColor of ["moss", "plum"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: 두 기기가 차례로 적는다
      await author.as.mutation(api.projects.colorCover, { projectId, coverAssetId, coverColor });
    }

    expect(await read()).toMatchObject({ coverAssetId, coverColor: "moss" });
    expect(await revisionsOf(t, projectId)).toEqual(before);
  });

  it("계산하는 사이에 표지가 바뀌었으면 앞 표지의 색을 적지 않는다", async () => {
    const { author, projectId, read, addCover } = await withCover();
    const [old, current] = [await addCover(), await addCover()];
    await author.as.mutation(api.projects.save, { projectId, coverAssetId: current });

    await author.as.mutation(api.projects.colorCover, {
      ...{ projectId, coverAssetId: old, coverColor: "moss" },
    });

    expect(await read()).not.toHaveProperty("coverColor");
  });

  it("정해진 이름이 아니면 거절한다", async () => {
    const { author, projectId, read, addCover } = await withCover();
    const coverAssetId = await addCover();
    const coverColor = "#ff0000" as "rose";

    await expect(
      author.as.mutation(api.projects.save, { projectId, coverAssetId, coverColor }),
    ).rejects.toMatchObject({ data: { code: "invalid-arguments" } });
    await expect(
      author.as.mutation(api.projects.colorCover, { projectId, coverAssetId, coverColor }),
    ).rejects.toMatchObject({ data: { code: "invalid-arguments" } });
    expect(await read()).not.toHaveProperty("coverAssetId");
  });
});

describe("글자 상한", () => {
  // 글자는 코드 포인트로 센다. 이 글자는 UTF-16 으로 둘이다.
  const text = (length: number) => "𠮷".repeat(length);
  const empty = { subjects: [], contributors: [] };
  const items = <Item>(count: number, item: Item) => new Array<Item>(count).fill(item);
  const largest = {
    title: text(500),
    language: text(35),
    metadata: {
      author: text(500),
      publisher: text(500),
      isbn: text(50),
      description: text(5000),
      subjects: items(40, text(100)),
      contributors: items(40, { name: text(120), role: text(50) }),
    },
  };

  it("모든 필드가 상한이어도 저장하고, 그런 책 200개를 한 트랜잭션에서 읽을 수 있다", async () => {
    const { t, author } = await twoAuthors();
    const { title, language } = largest;
    const projectId = await author.as.mutation(api.projects.create, { title, language });
    await author.as.mutation(api.projects.save, { projectId, ...largest });

    const project = await author.as.query(api.projects.get, { projectId });
    expect(project).toMatchObject(largest);
    expect(await revisionsOf(t, projectId)).toMatchObject([{ projectVersion: 2 }]);
    // 이 책에 없는 표지와 원본의 id, 버린 시각은 200바이트가 안 된다.
    expect((getDocumentSize(project) + 200) * 200).toBeLessThan(16 * 1024 * 1024);
  });

  it.each([
    { field: "title", max: 500, edit: { title: text(501) } },
    { field: "language", max: 35, edit: { language: text(36) } },
    { field: "author", max: 500, edit: { metadata: { ...empty, author: text(501) } } },
    { field: "publisher", max: 500, edit: { metadata: { ...empty, publisher: text(501) } } },
    { field: "isbn", max: 50, edit: { metadata: { ...empty, isbn: text(51) } } },
    { field: "description", max: 5000, edit: { metadata: { ...empty, description: text(5001) } } },
    { field: "subjects", max: 100, edit: { metadata: { ...empty, subjects: ["a", text(101)] } } },
    {
      field: "contributors.name",
      max: 120,
      edit: { metadata: { ...empty, contributors: [{ name: text(121), role: "ill" }] } },
    },
    {
      field: "contributors.role",
      max: 50,
      edit: { metadata: { ...empty, contributors: [{ name: "가", role: text(51) }] } },
    },
  ])("save 는 $max 자를 넘는 $field 를 거절하고 아무것도 고치지 않는다", async (sample) => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);
    const read = async () => ({
      project: await author.as.query(api.projects.get, { projectId }),
      revisions: await revisionsOf(t, projectId),
    });
    const before = await read();

    const { field, max, edit } = sample;
    await expect(
      author.as.mutation(api.projects.save, { projectId, ...edit }),
    ).rejects.toMatchObject({ data: { code: "field-too-long", field, max } });

    expect(await read()).toEqual(before);
  });

  it.each([
    { field: "subjects", metadata: { ...empty, subjects: items(41, "a") } },
    {
      field: "contributors",
      metadata: { ...empty, contributors: items(41, { name: "가", role: "ill" }) },
    },
  ])("save 는 40개를 넘는 $field 를 거절한다", async ({ field, metadata }) => {
    const { t, author } = await twoAuthors();
    const { projects: projectId } = await seedBook(t, author.id);

    await expect(
      author.as.mutation(api.projects.save, { projectId, metadata }),
    ).rejects.toMatchObject({ data: { code: "too-many-items", field, max: 40 } });
  });

  it.each([
    { field: "title", max: 500, book: { ...draft, title: text(501) } },
    { field: "language", max: 35, book: { ...draft, language: text(36) } },
  ])("create 는 $max 자를 넘는 $field 를 거절하고 만들지 않는다", async ({ field, max, book }) => {
    const { author } = await twoAuthors();

    await expect(author.as.mutation(api.projects.create, book)).rejects.toMatchObject({
      data: { code: "field-too-long", field, max },
    });

    expect(await author.as.query(api.projects.list, {})).toEqual([]);
  });
});
