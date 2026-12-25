// @vitest-environment node

/**
 * 모든 공개 함수를 소유자, 남, 로그아웃한 사람으로 부른다(ADR-0019). RLS 대신 `getOwned` 를 빠뜨린 함수를 잡는다.
 *
 * 공개 함수를 새로 만들면 `matrix` 에 줄을 더한다. 어느 인자가 id 인지는 함수의 검사기에서 읽는다.
 */

import {
  type DefaultFunctionArgs,
  type FunctionReference,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { ConvexError, type ValidatorJSON } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import schema from "../convex/schema.js";
import { backendFiles, publicFunctions } from "./audit.js";
import { unwrappedFunctions } from "./audit-exceptions.js";
import { seedBook, twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { png } from "./sampleFiles.js";

const NOW = Date.UTC(2026, 11, 26);

type Lifecycle = Doc<"projects">["lifecycle"];
type Shelf = Awaited<ReturnType<typeof seedShelf>>;
type World = Awaited<ReturnType<typeof setUp>>;
type Caller = Pick<World["t"], "query" | "mutation" | "action">;

const lifecycles: readonly Lifecycle[] = [
  { state: "importing" },
  { state: "active" },
  { state: "trashed", deletedAt: NOW },
  { state: "purging" },
];

/** 프로젝트의 상태를 보지 않고 `ownerId` 로만 확인하는 테이블(docs/ARCHITECTURE.md §5.2). */
const ignoresLifecycle: readonly string[] = ["imports"];

interface Row {
  /** 같은 함수가 여러 줄이면 다른 점을 뒤에 적는다. */
  title: string;
  name: string;
  /** 받아들이는 프로젝트의 상태 하나. */
  accepts: Lifecycle["state"];
  /** 소유자가 자기 문서로 부르면 성공하는 인자. id 는 선택 인자까지 모두, 서로 다른 것으로 채운다. */
  args: (shelf: Shelf) => DefaultFunctionArgs;
}

function row<Args extends DefaultFunctionArgs>(
  reference: FunctionReference<"query" | "mutation" | "action", "public", Args>,
  args: (shelf: Shelf) => NoInfer<Args>,
  { accepts = "active", note }: { accepts?: Lifecycle["state"]; note?: string } = {},
): Row {
  const name = getFunctionName(reference);
  return { title: note === undefined ? name : `${name}(${note})`, name, accepts, args };
}

const doc = '{"type":"doc","content":[]}';

const matrix: readonly Row[] = [
  row(api.projects.create, () => ({ title: "책", language: "ko" })),
  row(api.projects.list, () => ({})),
  row(api.projects.get, ({ projects }) => ({ projectId: projects })),
  row(api.projects.save, ({ projects, cover }) => ({ projectId: projects, coverAssetId: cover })),

  row(api.chapters.create, ({ projects }) => ({ projectId: projects, title: "2화" })),
  row(api.chapters.list, ({ projects }) => ({ projectId: projects })),
  row(api.chapters.getBody, ({ chapters }) => ({ chapterId: chapters })),
  row(api.chapters.currentVersion, ({ chapters }) => ({ chapterId: chapters })),
  row(api.chapters.save, ({ chapters }) => ({ chapterId: chapters, doc, baseVersion: 1 })),
  row(api.chapters.save, ({ chapters }) => ({ chapterId: chapters, doc, baseVersion: 0 }), {
    note: "오래된 저장",
  }),
  row(api.chapters.saveManual, ({ chapters }) => ({ chapterId: chapters, doc, baseVersion: 1 })),
  row(api.chapters.rename, ({ chapters }) => ({ chapterId: chapters, title: "고친 제목" })),
  row(api.chapters.setDraft, ({ chapters }) => ({ chapterId: chapters, isDraft: true })),
  row(api.chapters.remove, ({ chapters }) => ({ chapterId: chapters })),

  row(api.assets.requestUpload, ({ projects }) => ({
    projectId: projects,
    kind: "image" as const,
    contentType: "image/png",
    byteSize: 1,
  })),
  row(api.assets.register, ({ projects, uploaded }) => ({ projectId: projects, fileId: uploaded })),
  row(api.assets.register, ({ projects, files }) => ({ projectId: projects, fileId: files }), {
    note: "이미 등록한 파일",
  }),
  row(api.assets.getUrls, ({ assets, cover }) => ({ assetIds: [assets, cover] })),
  row(api.assets.removeFont, ({ font }) => ({ assetId: font })),

  row(api.audit.listMine, () => ({ paginationOpts: { numItems: 10, cursor: null } })),

  row(api.trash.list, () => ({})),
  row(api.trash.move, ({ projects }) => ({ projectId: projects })),
  row(api.trash.restore, ({ projects }) => ({ projectId: projects }), { accepts: "trashed" }),
  row(api.trash.purgeNow, ({ projects }) => ({ projectId: projects }), { accepts: "trashed" }),
];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function setUp() {
  const blob = memoryBlob();
  const authors = await twoAuthors({ "../convex/blobStore.ts": async () => blob.module });
  const seed = async (ownerId: Id<"users">, state: Lifecycle["state"]) =>
    await seedShelf({ ...authors, blob }, ownerId, state);
  return { ...authors, seed };
}

/** 책 하나와 거기 딸린 표지, 폰트, 올렸지만 등록하지 않은 이미지. */
async function seedShelf(
  {
    t,
    blob,
  }: Pick<Awaited<ReturnType<typeof twoAuthors>>, "t"> & {
    blob: ReturnType<typeof memoryBlob>;
  },
  ownerId: Id<"users">,
  state: Lifecycle["state"],
) {
  const lifecycle = lifecycles.find((each) => each.state === state)!;
  const book = await seedBook(t, ownerId, lifecycle);
  const projectId = book.projects;
  const pathname = `files/${projectId}.png`;
  blob.files.set(pathname, { bytes: png, etag: "uploaded" });
  const others = await t.run(async ({ db }) => {
    await db.insert("auditLog", {
      ...{ actor: "user", action: "restore", notes: "author-request" },
      ...{ targetUserId: ownerId, targetResource: "projects", targetId: projectId },
    });
    const file = { ownerId, projectId, byteSize: png.length, uploadExpiresAt: NOW };
    const addAsset = async (kind: "cover" | "font", contentType: string) => {
      const fileId = await db.insert("files", {
        ...{ ...file, kind, contentType },
        pathname: `files/${projectId}-${kind}`,
        state: { kind: "stored", etag: kind },
      });
      return await db.insert("assets", {
        ...{ projectId, kind, contentType },
        ...{ fileId, uploadFileId: fileId },
      });
    };
    return {
      cover: await addAsset("cover", "image/png"),
      font: await addAsset("font", "font/woff2"),
      uploaded: await db.insert("files", {
        ...{ ...file, pathname, kind: "image", contentType: "image/png" },
        state: { kind: "reserved" },
      }),
    };
  });
  return { ...book, ...others };
}

/** 앱의 모든 행과 예약된 함수. */
const everything = async ({ t }: World) =>
  await t.run(async ({ db }) => [
    await db.system.query("_scheduled_functions").take(1000),
    ...(await Promise.all(
      (Object.keys(schema.tables) as (keyof typeof schema.tables)[]).map(
        async (table) => await db.query(table).take(1000),
      ),
    )),
  ]);

interface GivenId {
  table: string;
  id: string;
}

/** 검사기에서 id 자리를 모두 찾아 `value` 가 거기 넣은 것을 준다. 비운 자리가 있으면 확인하지 못하므로 예외다. */
function idsIn(type: ValidatorJSON, value: unknown): GivenId[] {
  switch (type.type) {
    case "id":
      if (typeof value !== "string") {
        throw new Error(`${type.tableName} 의 id 를 넣지 않은 인자가 있다`);
      }
      return [{ table: type.tableName, id: value }];
    case "array": {
      const items: unknown[] = Array.isArray(value) && value.length > 0 ? value : [undefined];
      return items.flatMap((item) => idsIn(type.value, item));
    }
    case "union":
      return type.value.flatMap((member) => idsIn(member, value));
    case "object":
      return Object.entries(type.value).flatMap(([field, { fieldType }]) =>
        idsIn(fieldType, (value as Record<string, unknown> | undefined)?.[field]),
      );
    case "any":
    case "record":
      throw new Error(`${type.type} 인자에는 id 가 숨을 수 있다`);
    default:
      return [];
  }
}

const backend = await backendFiles();

interface Definition {
  isQuery?: true;
  isAction?: true;
  exportArgs: () => string;
}

/** 실제로 배포되는 함수의 정의. */
function definitionOf({ name }: Row): Definition {
  const [path, exported] = name.split(":") as [string, string];
  return backend.find((file) => file.path === `${path}.ts`)?.module[exported] as Definition;
}

/** 작가가 받는 답. 우리가 던진 오류는 그 값을, 뜻하지 않은 오류는 글자를 준다. */
async function call(
  target: Row,
  caller: Caller,
  args: DefaultFunctionArgs,
): Promise<{ answer: unknown } | { error: unknown }> {
  const { isQuery, isAction } = definitionOf(target);
  try {
    if (isQuery) {
      return { answer: await caller.query(makeFunctionReference<"query">(target.name), args) };
    }
    return {
      answer: await (isAction
        ? caller.action(makeFunctionReference<"action">(target.name), args)
        : caller.mutation(makeFunctionReference<"mutation">(target.name), args)),
    };
  } catch (error) {
    return { error: error instanceof ConvexError ? error.data : String(error) };
  }
}

const givenIds = (target: Row, shelf: Shelf) =>
  idsIn(JSON.parse(definitionOf(target).exportArgs()), target.args(shelf));

/** `own` 으로 채운 인자에서 id 를 하나씩, 마지막에는 모두 `other` 의 것으로 바꾼다. */
function swapped(target: Row, own: Shelf, other: Shelf) {
  const given = givenIds(target, own);
  const others = givenIds(target, other);
  const oneByOne = given.map(({ table, id }, index) => ({
    tables: [table],
    args: JSON.parse(
      JSON.stringify(target.args(own)).replaceAll(
        JSON.stringify(id),
        JSON.stringify(others[index]!.id),
      ),
    ) as DefaultFunctionArgs,
  }));
  return [...oneByOne, { tables: given.map(({ table }) => table), args: target.args(other) }];
}

/** 하나씩 불러 인자와 답을 나란히 준다. */
async function callEach(target: Row, caller: Caller, calls: readonly DefaultFunctionArgs[]) {
  const results: object[] = [];
  for (const args of calls) {
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 호출이 새어 바꾼 것을 다음 호출과 섞지 않는다
    results.push({ args, ...(await call(target, caller, args)) });
  }
  return results;
}

const allNotFound = (calls: readonly DefaultFunctionArgs[]) =>
  calls.map((args) => ({ args, error: { code: "not-found" } }));

const withIds = matrix.filter((target) => /"type":"id"/u.test(definitionOf(target).exportArgs()));
const withoutIds = matrix.filter((target) => !withIds.includes(target));

describe("공개 함수의 거부 매트릭스", () => {
  it("이름을 적은 예외 말고는 공개 함수가 모두 있다", () => {
    const guarded = backend
      .flatMap(publicFunctions)
      .filter((name) => !unwrappedFunctions.includes(name));

    expect(new Set(matrix.map(({ name }) => name))).toEqual(new Set(guarded));
  });

  it.each(matrix)("$title 은 소유자에게 답한다", async (target) => {
    const world = await setUp();
    const { author, seed } = world;
    const own = await seed(author.id, target.accepts);

    expect(await call(target, author.as, target.args(own))).toHaveProperty("answer");
  });

  it.each(matrix)("$title 은 로그아웃이면 예외다", async (target) => {
    const world = await setUp();
    const { author, loggedOut, seed } = world;
    const args = target.args(await seed(author.id, target.accepts));
    const before = await everything(world);

    expect(await call(target, loggedOut, args)).toEqual({ error: { code: "unauthenticated" } });
    expect(await everything(world)).toEqual(before);
  });

  it.each(withIds)("$title 은 남의 id 와 없는 id 에 같은 오류를 낸다", async (target) => {
    const world = await setUp();
    const { t, author, stranger, seed } = world;
    const own = await seed(stranger.id, target.accepts);
    const theirs = await seed(author.id, target.accepts);
    const calls = swapped(target, own, theirs).map(({ args }) => args);

    const before = await everything(world);
    expect(await callEach(target, stranger.as, calls)).toEqual(allNotFound(calls));
    expect(await everything(world)).toEqual(before);

    await t.run(async ({ db }) => {
      await Promise.all(Object.values(theirs).map((id) => db.delete(id)));
    });
    expect(await callEach(target, stranger.as, calls)).toEqual(allNotFound(calls));
  });

  it.each(
    withIds.flatMap((target) =>
      lifecycles
        .filter(({ state }) => state !== target.accepts)
        .map(({ state }) => ({ title: target.title, state, target })),
    ),
  )("$title 은 자기 것이라도 $state 이면 같은 오류를 낸다", async ({ state, target }) => {
    const world = await setUp();
    const { author, seed } = world;
    const own = await seed(author.id, target.accepts);
    const hidden = await seed(author.id, state);
    const calls = swapped(target, own, hidden)
      .filter(({ tables }) => !tables.every((table) => ignoresLifecycle.includes(table)))
      .map(({ args }) => args);

    const before = await everything(world);
    expect(await callEach(target, author.as, calls)).toEqual(allNotFound(calls));
    expect(await everything(world)).toEqual(before);
  });

  it.each(withoutIds)("$title 의 답에는 남의 문서가 없다", async (target) => {
    const { author, stranger, seed } = await setUp();
    const shelves = await Promise.all(lifecycles.map(({ state }) => seed(author.id, state)));
    const theirs = [author.id, ...shelves.flatMap((shelf) => Object.values(shelf))];

    const outcome = await call(target, stranger.as, target.args(shelves[0]!));

    expect(outcome).toHaveProperty("answer");
    const answer = JSON.stringify(outcome);
    expect(theirs.filter((id) => answer.includes(JSON.stringify(id)))).toEqual([]);
  });
});
