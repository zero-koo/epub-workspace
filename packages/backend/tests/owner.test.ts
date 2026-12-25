import { type ApiFromModules, anyApi } from "convex/server";
import { describe, expect, it } from "vitest";
import { seedBook, twoAuthors } from "./fixtures.js";

const { ownerProbe } = anyApi as unknown as ApiFromModules<{
  ownerProbe: typeof import("./ownerProbe.js");
}>;

const setUp = async () =>
  await twoAuthors({ "../convex/ownerProbe.ts": async () => await import("./ownerProbe.js") });

const unauthenticated = { data: { code: "unauthenticated" } };
const notFound = { data: { code: "not-found" } };

/** `imports` 는 프로젝트의 상태를 보지 않으므로 따로 확인한다. */
const projectTables = [
  "projects",
  "chapters",
  "chapterVersions",
  "chapterBodies",
  "assets",
  "exports",
  "files",
] as const;

const inactive = [
  { state: "importing" },
  { state: "trashed", deletedAt: 1 },
  { state: "purging" },
] as const;

describe("소유자 래퍼", () => {
  it("query, mutation, action 에 부른 작가가 ctx.owner 로 들어온다", async () => {
    const { author, stranger } = await setUp();

    expect((await author.as.query(ownerProbe.read, {}))._id).toBe(author.id);
    expect((await author.as.mutation(ownerProbe.write, {}))._id).toBe(author.id);
    expect((await stranger.as.query(ownerProbe.read, {}))._id).toBe(stranger.id);
  });

  it("로그아웃이면 셋 다 예외다", async () => {
    const { loggedOut } = await setUp();

    await expect(loggedOut.query(ownerProbe.read, {})).rejects.toMatchObject(unauthenticated);
    await expect(loggedOut.mutation(ownerProbe.write, {})).rejects.toMatchObject(unauthenticated);
    await expect(loggedOut.action(ownerProbe.act, {})).rejects.toMatchObject(unauthenticated);
  });

  it("users 행이 없어졌거나 id 가 아닌 신원도 로그아웃과 같다", async () => {
    const { t, author } = await setUp();
    await t.run(async (ctx) => await ctx.db.delete("users", author.id));
    const forged = t.withIdentity({ subject: "아무 글자" });

    await expect(author.as.query(ownerProbe.read, {})).rejects.toMatchObject(unauthenticated);
    await expect(forged.query(ownerProbe.read, {})).rejects.toMatchObject(unauthenticated);
  });

  it("ownerAction 에는 db 가 없고, 안에서 부른 내부 함수가 같은 소유자를 본다", async () => {
    const { author } = await setUp();

    const { hasDb, owners } = await author.as.action(ownerProbe.act, {});

    expect(hasDb).toBe(false);
    expect(owners.map(({ _id }) => _id)).toEqual([author.id, author.id, author.id]);
  });
});

describe("getOwned", () => {
  it.each([...projectTables, "imports"] as const)("자기 %s 문서를 준다", async (table) => {
    const { t, author } = await setUp();
    const book = await seedBook(t, author.id);
    const target = { table, id: book[table] } as Target;

    expect(await author.as.query(ownerProbe.get, { target })).toBe(book[table]);
  });

  it.each([...projectTables, "imports"] as const)(
    "남의 %s 문서와 없는 문서에 같은 오류를 낸다",
    async (table) => {
      const { t, author, stranger } = await setUp();
      const book = await seedBook(t, author.id);
      const target = { table, id: book[table] } as Target;

      await expect(stranger.as.query(ownerProbe.get, { target })).rejects.toMatchObject(notFound);

      await t.run(async (ctx) => await ctx.db.delete(table, book[table]));
      await expect(author.as.query(ownerProbe.get, { target })).rejects.toMatchObject(notFound);
    },
  );

  it.each(inactive.flatMap((lifecycle) => projectTables.map((table) => ({ lifecycle, table }))))(
    "$lifecycle.state 프로젝트의 $table 문서에도 같은 오류를 낸다",
    async ({ lifecycle, table }) => {
      const { t, author } = await setUp();
      const book = await seedBook(t, author.id, lifecycle);
      const target = { table, id: book[table] } as Target;

      await expect(author.as.query(ownerProbe.get, { target })).rejects.toMatchObject(notFound);
    },
  );

  it("가져오는 중인 프로젝트의 imports 행은 소유자가 볼 수 있다", async () => {
    const { t, author, stranger } = await setUp();
    const { imports } = await seedBook(t, author.id, { state: "importing" });
    const target = { table: "imports", id: imports } as const;

    expect(await author.as.query(ownerProbe.get, { target })).toBe(imports);
    await expect(stranger.as.query(ownerProbe.get, { target })).rejects.toMatchObject(notFound);
  });

  it("프로젝트가 아직 없는 파일은 올린 작가만 본다", async () => {
    const { t, author, stranger } = await setUp();
    const { files } = await seedBook(t, author.id);
    await t.run(async (ctx) => await ctx.db.patch("files", files, { projectId: undefined }));
    const target = { table: "files", id: files } as const;

    expect(await author.as.query(ownerProbe.get, { target })).toBe(files);
    await expect(stranger.as.query(ownerProbe.get, { target })).rejects.toMatchObject(notFound);
  });
});

describe("getOwnedTrashedProject", () => {
  it("휴지통에 있는 자기 프로젝트만 준다", async () => {
    const { t, author, stranger } = await setUp();
    const trashed = await seedBook(t, author.id, { state: "trashed", deletedAt: 1 });
    const active = await seedBook(t, author.id);
    const purging = await seedBook(t, author.id, { state: "purging" });
    const getTrashed = (who: typeof author, id: typeof trashed.projects) =>
      who.as.query(ownerProbe.getTrashed, { id });

    expect(await getTrashed(author, trashed.projects)).toBe(trashed.projects);
    await expect(getTrashed(stranger, trashed.projects)).rejects.toMatchObject(notFound);
    await expect(getTrashed(author, active.projects)).rejects.toMatchObject(notFound);
    await expect(getTrashed(author, purging.projects)).rejects.toMatchObject(notFound);
  });
});

type Target = (typeof ownerProbe.get)["_args"]["target"];
