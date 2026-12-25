// @vitest-environment node

import { type DefaultFunctionArgs, makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { backendFiles } from "./audit.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { png, woff2 } from "./sampleFiles.js";

const NOW = Date.UTC(2026, 11, 26);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const code = (value: string) => ({ data: { code: value } });
const notFound = code("not-found");
const trashed: Doc<"projects">["lifecycle"] = { state: "trashed", deletedAt: NOW };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function setUp() {
  const blob = memoryBlob();
  const backend = await twoAuthors({ "../convex/blobStore.ts": async () => blob.module });
  const { t, author } = backend;

  const create = async (title = "책", who = author) =>
    await who.as.mutation(api.projects.create, { title, language: "ko" });
  const move = async (projectId: Id<"projects">, who = author) =>
    await who.as.mutation(api.trash.move, { projectId });
  const restore = async (projectId: Id<"projects">, who = author) =>
    await who.as.mutation(api.trash.restore, { projectId });
  const purgeNow = async (projectId: Id<"projects">, who = author) =>
    await who.as.mutation(api.trash.purgeNow, { projectId });
  const list = async (who = author) => await who.as.query(api.trash.list, {});

  const reserve = async (projectId: Id<"projects">) =>
    await author.as.action(api.assets.requestUpload, {
      projectId,
      kind: "image",
      contentType: "image/png",
      byteSize: png.length,
    });
  const register = async (projectId: Id<"projects">, fileId: Id<"files">) =>
    await author.as.action(api.assets.register, { projectId, fileId });

  const lifecycleOf = async (projectId: Id<"projects">) =>
    await t.run(async ({ db }) => (await db.get("projects", projectId))?.lifecycle);
  const auditLog = async () =>
    (await t.run(async ({ db }) => await db.query("auditLog").take(100))).map(
      ({ actor, action, notes, targetId, targetUserId }) => ({
        ...{ actor, action, notes, targetId, targetUserId },
      }),
    );

  return {
    ...{ ...backend, blob, create, move, restore, purgeNow, list },
    ...{ reserve, register, lifecycleOf, auditLog },
  };
}

describe("휴지통에 보내기", () => {
  it("활성 목록에서 빠지고 휴지통에 최근에 버린 것부터 보인다", async () => {
    const { author, stranger, create, move, list } = await setUp();
    const [first, second, kept] = [await create("가"), await create("나"), await create("다")];
    await move(await create("남의 책", stranger), stranger);

    await move(second);
    vi.setSystemTime(NOW + DAY);
    await move(first);

    const active = await author.as.query(api.projects.list, {});
    expect(active.map(({ _id }) => _id)).toEqual([kept]);
    const books = await list();
    expect(books.map(({ _id, title }) => [_id, title])).toEqual([
      [first, "가"],
      [second, "나"],
    ]);
    expect(books[0]!.deletedAt - books[1]!.deletedAt).toBeGreaterThan(DAY - MINUTE);
  });

  it("활성, 가져오는 중, 영구 삭제 중인 프로젝트는 휴지통에 보이지 않는다", async () => {
    const { t, author, list } = await setUp();
    await seedBook(t, author.id);
    await seedBook(t, author.id, { state: "importing" });
    await seedBook(t, author.id, { state: "purging" });

    expect(await list()).toEqual([]);
  });
});

describe("되살리기", () => {
  it("챕터, 본문, 이미지, 표지, 폰트가 보내기 전과 똑같이 돌아온다", async () => {
    const { t, author, blob, create, move, restore, reserve, register } = await setUp();
    const projectId = await create();
    const chapterId = await author.as.mutation(api.chapters.create, { projectId, title: "1화" });
    const upload = async (kind: "cover" | "font", contentType: string, bytes: Uint8Array) => {
      const declared = { projectId, kind, contentType, byteSize: bytes.length };
      const { fileId, uploadUrl } = await author.as.action(api.assets.requestUpload, declared);
      blob.upload(uploadUrl, bytes);
      return await register(projectId, fileId);
    };
    const { fileId, uploadUrl } = await reserve(projectId);
    blob.upload(uploadUrl, png);
    const image = await register(projectId, fileId);
    const cover = await upload("cover", "image/png", png);
    const font = await upload("font", "font/woff2", woff2);
    await author.as.mutation(api.projects.save, { projectId, coverAssetId: cover });
    const doc = JSON.stringify({
      type: "doc",
      content: [{ type: "image", attrs: { src: image, alt: "" } }],
    });
    await author.as.mutation(api.chapters.saveManual, { chapterId, doc, baseVersion: 1 });
    const read = async () => ({
      project: await author.as.query(api.projects.get, { projectId }),
      chapters: await author.as.query(api.chapters.list, { projectId }),
      body: await author.as.query(api.chapters.getBody, { chapterId }),
      rows: await t.run(async ({ db }) => [
        await db.query("chapterVersions").take(100),
        await db.query("assets").take(100),
        await db.query("assetRefs").take(100),
        await db.query("files").take(100),
      ]),
    });
    const before = await read();

    await move(projectId);
    await restore(projectId);

    expect(await read()).toEqual(before);
    expect(before.body.doc).toBe(doc);
    const assetIds = [image, cover, font];
    const urls = await author.as.action(api.assets.getUrls, { assetIds });
    expect(urls.map(blob.download)).toEqual([png, png, woff2]);
    const saved = await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion: 2 });
    expect(saved).toEqual({ stale: false, version: 3 });
  });

  it("활성 프로젝트가 20개면 거절하고, 하나를 비우면 된다", async () => {
    const { create, move, restore, lifecycleOf, auditLog } = await setUp();
    const target = await create();
    await move(target);
    const active: Id<"projects">[] = [];
    for (let count = 0; count < 20; count += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: 한도를 하나씩 채운다
      active.push(await create());
    }

    await expect(restore(target)).rejects.toMatchObject(code("project-limit-reached"));
    expect((await lifecycleOf(target))?.state).toBe("trashed");
    expect((await auditLog()).map(({ action }) => action)).toEqual(["soft-delete"]);

    await move(active[0]!);
    await restore(target);
    expect(await lifecycleOf(target)).toEqual({ state: "active" });
  });
});

describe("감사 로그", () => {
  it("보내기, 되살리기, 지금 영구 삭제가 한 줄씩 남는다", async () => {
    const { t, author, create, move, restore, purgeNow, auditLog } = await setUp();
    const projectId = await create("비밀 제목");

    await move(projectId);
    await restore(projectId);
    await move(projectId);
    await purgeNow(projectId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const entry = {
      ...{ actor: "user", notes: "author-request" },
      ...{ targetId: projectId, targetUserId: author.id },
    };
    expect(await auditLog()).toEqual(
      ["soft-delete", "restore", "soft-delete", "hard-delete"].map((action) => ({
        ...entry,
        action,
      })),
    );
  });
});

describe("진행 중이던 업로드와 저장", () => {
  it("보낸 뒤에 끝난 업로드는 등록되지 않고, 되살리면 등록할 수 있다", async () => {
    const { blob, create, move, restore, reserve, register } = await setUp();
    const projectId = await create();
    const { fileId, uploadUrl } = await reserve(projectId);

    await move(projectId);
    blob.upload(uploadUrl, png);
    await expect(register(projectId, fileId)).rejects.toMatchObject(notFound);

    await restore(projectId);
    expect(await register(projectId, fileId)).toEqual(expect.any(String));
  });

  it("등록이 Blob 을 확인하는 사이에 휴지통에 보내면 에셋이 생기지 않는다", async () => {
    const { t, author, blob, create, move, reserve } = await setUp();
    const projectId = await create();
    const { fileId, uploadUrl } = await reserve(projectId);
    blob.upload(uploadUrl, png);
    await author.as.query(internal.assets.uploadToRegister, { projectId, fileId });

    await move(projectId);

    const head = { byteSize: png.length, etag: "x" };
    await expect(
      author.as.mutation(internal.assets.finishRegister, { projectId, fileId, head }),
    ).rejects.toMatchObject(notFound);
    const { assets, file } = await t.run(async ({ db }) => ({
      assets: await db.query("assets").take(10),
      file: await db.get("files", fileId),
    }));
    expect(assets).toEqual([]);
    expect(file?.state.kind).toBe("reserved");
  });

  it("동시에 온 저장은 먼저면 남고 나중이면 거절된다", async () => {
    const { t, author, create, move } = await setUp();
    const projectId = await create();
    const chapterId = await author.as.mutation(api.chapters.create, { projectId, title: "1화" });
    const save = async (baseVersion: number) =>
      await author.as.mutation(api.chapters.save, {
        ...{ chapterId, baseVersion },
        doc: JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }),
      });
    const versions = async () =>
      (await t.run(async ({ db }) => await db.query("chapterVersions").take(10))).length;

    const [saved] = await Promise.all([save(1), move(projectId)]);
    expect(saved).toEqual({ stale: false, version: 2 });
    await expect(save(2)).rejects.toMatchObject(notFound);
    expect(await versions()).toBe(2);
  });
});

describe("접근", () => {
  const targeted = ["move", "restore", "purgeNow"] as const;
  /** 함수마다 받아들이는 상태는 하나다. */
  const accepted = { move: "active", restore: "trashed", purgeNow: "trashed" };
  const lifecycles: Doc<"projects">["lifecycle"][] = [
    { state: "importing" },
    { state: "active" },
    trashed,
    { state: "purging" },
  ];
  const everything = async ({ t }: Awaited<ReturnType<typeof setUp>>) =>
    await t.run(async ({ db }) => [
      await db.query("projects").take(100),
      await db.query("auditLog").take(100),
      await db.system.query("_scheduled_functions").take(100),
    ]);

  it.each(
    targeted.flatMap((name) =>
      lifecycles
        .filter(({ state }) => state !== accepted[name])
        .map((lifecycle) => ({ name, lifecycle })),
    ),
  )("$name 은 $lifecycle.state 프로젝트를 없는 것으로 본다", async ({ name, lifecycle }) => {
    const backend = await setUp();
    const { projects } = await seedBook(backend.t, backend.author.id, lifecycle);
    const before = await everything(backend);

    await expect(backend[name](projects)).rejects.toMatchObject(notFound);
    expect(await everything(backend)).toEqual(before);
  });

  it.each(targeted)("%s 는 남의 프로젝트와 없는 프로젝트에 같은 오류를 낸다", async (name) => {
    const backend = await setUp();
    const { t, author, stranger } = backend;
    const lifecycle = accepted[name] === "active" ? ({ state: "active" } as const) : trashed;
    const { projects } = await seedBook(t, author.id, lifecycle);
    const before = await everything(backend);

    await expect(backend[name](projects, stranger)).rejects.toMatchObject(notFound);
    expect(await everything(backend)).toEqual(before);

    await t.run(async ({ db }) => await db.delete("projects", projects));
    await expect(backend[name](projects)).rejects.toMatchObject(notFound);
  });

  it("로그아웃이면 모두 예외다", async () => {
    const { t, author, loggedOut } = await setUp();
    const { projects: projectId } = await seedBook(t, author.id);
    const unauthenticated = code("unauthenticated");

    await expect(loggedOut.query(api.trash.list, {})).rejects.toMatchObject(unauthenticated);
    await Promise.all(
      targeted.map(
        async (name) =>
          await expect(loggedOut.mutation(api.trash[name], { projectId })).rejects.toMatchObject(
            unauthenticated,
          ),
      ),
    );
  });
});

/** Convex 가 함수마다 내주는 인자의 모양. */
type ArgType =
  | { type: "id"; tableName: string }
  | { type: "array"; value: ArgType }
  | { type: "union"; value: ArgType[] }
  | { type: "literal"; value: unknown }
  | { type: "object"; value: Record<string, { fieldType: ArgType; optional: boolean }> }
  | { type: "string" | "number" | "boolean" | "null" | "any" };

type Book = Awaited<ReturnType<typeof seedBook>>;
type Kind = "query" | "mutation" | "action";

function kindOf(definition: object): Kind {
  if ("isQuery" in definition) {
    return "query";
  }
  return "isAction" in definition ? "action" : "mutation";
}

/** 필요한 인자만 채운다. id 자리에는 `book` 의 문서를 넣는다. */
function fill(arg: ArgType, book: Book): unknown {
  switch (arg.type) {
    case "id":
      return book[arg.tableName as keyof Book];
    case "array":
      return [fill(arg.value, book)];
    case "union":
      return fill(arg.value[0]!, book);
    case "literal":
      return arg.value;
    case "object":
      return Object.fromEntries(
        Object.entries(arg.value)
          .filter(([, { optional }]) => !optional)
          .map(([name, { fieldType }]) => [name, fill(fieldType, book)]),
      );
    case "string":
      return "x";
    case "number":
      return 1;
    case "boolean":
      return false;
    default:
      return null;
  }
}

describe("다른 모든 공개 함수", async () => {
  // `imports` 는 프로젝트의 상태와 상관없이 소유자가 본다(docs/ARCHITECTURE.md §5.2).
  const owned =
    /"tableName":"(?:projects|chapters|chapterVersions|chapterBodies|assets|exports|files)"/u;
  const functions = (await backendFiles())
    .filter(({ path }) => path !== "trash.ts")
    .flatMap(({ path, module }) =>
      Object.entries(module).flatMap(([name, value]) => {
        if (typeof value !== "function" || !("isPublic" in value) || !("exportArgs" in value)) {
          return [];
        }
        const args = (value.exportArgs as () => string)();
        const kind = kindOf(value);
        const reference = `${path.replace(".ts", "")}:${name}`;
        return owned.test(args) ? [{ reference, kind, args: JSON.parse(args) as ArgType }] : [];
      }),
    );

  it("프로젝트에 딸린 문서를 받는 함수를 찾는다", () => {
    expect(functions.map(({ reference }) => reference)).toEqual(
      expect.arrayContaining(["projects:get", "chapters:save", "assets:getUrls"]),
    );
  });

  it.each(functions)("$reference 에는 휴지통의 프로젝트가 없다", async (target) => {
    const { t, author } = await setUp();
    const callers: Record<Kind, (name: string, args: DefaultFunctionArgs) => Promise<unknown>> = {
      query: async (name, args) =>
        await author.as.query(makeFunctionReference<"query">(name), args),
      mutation: async (name, args) =>
        await author.as.mutation(makeFunctionReference<"mutation">(name), args),
      action: async (name, args) =>
        await author.as.action(makeFunctionReference<"action">(name), args),
    };
    const call = async (lifecycle: Doc<"projects">["lifecycle"]) => {
      const args = fill(
        target.args,
        await seedBook(t, author.id, lifecycle),
      ) as DefaultFunctionArgs;
      try {
        await callers[target.kind](target.reference, args);
        return "ok";
      } catch (error) {
        return (error as { data?: { code: string } }).data?.code ?? String(error);
      }
    };

    // 같은 인자로 활성 프로젝트를 부르면 다른 답이 온다. 인자가 틀려서 난 오류가 아니다.
    expect(await call({ state: "active" })).not.toBe("not-found");
    expect(await call(trashed)).toBe("not-found");
    expect(await call({ state: "purging" })).toBe("not-found");
  });
});
