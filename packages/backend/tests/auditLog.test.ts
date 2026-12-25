import { type ApiFromModules, anyApi } from "convex/server";
import { describe, expect, expectTypeOf, it } from "vitest";
import { api } from "../convex/_generated/api.js";
import type { Doc } from "../convex/_generated/dataModel.js";
import { type AuditEntry, writeAudit } from "../convex/audit.js";
import { seedBook, twoAuthors } from "./fixtures.js";

const { auditProbe } = anyApi as unknown as ApiFromModules<{
  auditProbe: typeof import("./auditProbe.js");
}>;

const setUp = async () => {
  const backend = await twoAuthors({
    "../convex/auditProbe.ts": async () => await import("./auditProbe.js"),
  });
  return { ...backend, project: await seedProject(backend.t, backend.author.id) };
};

const seedProject = async (...[t, ownerId]: Parameters<typeof seedBook>) => {
  const { projects } = await seedBook(t, ownerId);
  return await t.run(async (ctx) => (await ctx.db.get("projects", projects))!);
};

type Backend = Awaited<ReturnType<typeof setUp>>;

const write = async ({ t }: Backend, entry: AuditEntry) =>
  await t.run(async (ctx) => await writeAudit(ctx, entry));

const list = async (who: Backend["author"], numItems = 10, cursor: string | null = null) =>
  await who.as.query(api.audit.listMine, { paginationOpts: { numItems, cursor } });

const rows = async ({ t }: Backend) =>
  await t.run(async (ctx) => await ctx.db.query("auditLog").take(10));

const byAuthor = (
  action: "soft-delete" | "restore" | "hard-delete",
  project: Doc<"projects">,
): AuditEntry => ({
  actor: "user",
  action,
  notes: "author-request",
  project,
});

describe("writeAudit", () => {
  it("부른 mutation 이 성공하면 누가 무엇을 했는지 한 줄 남는다", async () => {
    const backend = await setUp();
    const { author, project } = backend;

    await author.as.mutation(auditProbe.moveToTrash, {
      projectId: project._id,
      failAfterwards: false,
    });

    expect(await rows(backend)).toEqual([
      {
        _id: expect.any(String),
        _creationTime: expect.any(Number),
        actor: "user",
        actorId: author.id,
        targetUserId: author.id,
        targetResource: "projects",
        targetId: project._id,
        action: "soft-delete",
        notes: "author-request",
      },
    ]);
  });

  it("부른 mutation 이 기록한 뒤에 실패하면 남지 않는다", async () => {
    const backend = await setUp();
    const { author, project } = backend;

    await expect(
      author.as.mutation(auditProbe.moveToTrash, { projectId: project._id, failAfterwards: true }),
    ).rejects.toThrow("기록한 뒤에 실패");

    expect(await rows(backend)).toEqual([]);
  });

  it("예약 작업이 한 일에는 한 사람을 적지 않는다", async () => {
    const backend = await setUp();
    const { author, project } = backend;

    await write(backend, {
      actor: "system",
      action: "hard-delete",
      notes: "retention-expired",
      project,
    });

    const [row] = await rows(backend);
    expect(row).toMatchObject({ actor: "system", targetUserId: author.id });
    expect(row).not.toHaveProperty("actorId");
  });
});

describe("항목에 원고가 들어갈 자리가 없다", () => {
  it("아무 글이나 받는 필드가 없다", () => {
    type FreeText<Entry> = Entry extends unknown
      ? { [Key in keyof Entry]: string extends Entry[Key] ? Key : never }[keyof Entry]
      : never;

    expectTypeOf<FreeText<{ notes: string }>>().toEqualTypeOf<"notes">();
    expectTypeOf<FreeText<AuditEntry>>().toBeNever();
  });

  it("제목이 든 프로젝트와 다른 필드를 넘겨도 저장하지 않는다", async () => {
    const backend = await setUp();
    const entry = { ...byAuthor("soft-delete", backend.project), doc: "옛날 옛적에" };

    await write(backend, entry);

    const saved = JSON.stringify(await rows(backend));
    expect(backend.project.title).toBe("첫 책");
    expect(saved).toContain(backend.project._id);
    expect(saved).not.toMatch(/첫 책|옛날 옛적에/u);
  });
});

describe("audit.listMine", () => {
  it("자기 항목만 최신순으로 나눠 준다", async () => {
    const backend = await setUp();
    const { t, author, stranger, project } = backend;
    const strangersProject = await seedProject(t, stranger.id);
    await write(backend, byAuthor("soft-delete", project));
    await write(backend, byAuthor("soft-delete", strangersProject));
    await write(backend, byAuthor("restore", project));
    await write(backend, byAuthor("hard-delete", project));

    const first = await list(author, 2);
    const second = await list(author, 2, first.continueCursor);

    expect(first.page.map(({ action }) => action)).toEqual(["hard-delete", "restore"]);
    expect(first.isDone).toBe(false);
    expect(second.page.map(({ action }) => action)).toEqual(["soft-delete"]);
    expect(second.isDone).toBe(true);
    expect((await list(stranger)).page.map(({ targetId }) => targetId)).toEqual([
      strangersProject._id,
    ]);
  });

  it("대상 작가가 없는 항목은 아무에게도 보이지 않는다", async () => {
    const { t, author } = await setUp();
    await t.run(
      async (ctx) =>
        await ctx.db.insert("auditLog", {
          actor: "operator",
          targetResource: "deployment",
          action: "restore-from-backup",
          notes: "",
        }),
    );

    expect((await list(author)).page).toEqual([]);
  });

  it("로그아웃이면 예외다", async () => {
    const { loggedOut } = await setUp();

    await expect(
      loggedOut.query(api.audit.listMine, { paginationOpts: { numItems: 10, cursor: null } }),
    ).rejects.toMatchObject({ data: { code: "unauthenticated" } });
  });
});
