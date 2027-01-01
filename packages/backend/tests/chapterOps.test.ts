// biome-ignore-all lint/performance/noAwaitInLoops: 저장과 옮기기는 앞의 결과에 차례로 한다

import { array, assert, nat, property, tuple } from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";

const NOW = Date.UTC(2026, 11, 26);
const DAY = 24 * 60 * 60 * 1000;

/** Convex 의 트랜잭션 한도(docs/adr/0018). */
const limits = {
  bytesRead: 16 * 1024 * 1024,
  bytesWritten: 16 * 1024 * 1024,
  databaseQueries: 4096,
  documentsRead: 32_000,
  documentsWritten: 16_000,
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const docOf = (...content: unknown[]) => JSON.stringify({ type: "doc", content });
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const image = (src: string, caption?: string) => ({
  type: "image",
  attrs: { src, alt: "" },
  ...(caption !== undefined && { content: [{ type: "text", text: caption }] }),
});

async function setUp() {
  const { t, author } = await twoAuthors();
  const newProject = async () =>
    await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const projectId = await newProject();
  const create = async (title: string, project = projectId) =>
    await author.as.mutation(api.chapters.create, { projectId: project, title });

  const move = async (chapterId: Id<"chapters">, after: Id<"chapters"> | null) =>
    await author.as.mutation(api.chapterOps.move, { chapterId, after });
  const list = async () => await author.as.query(api.chapters.list, { projectId });
  const titles = async () => (await list()).map(({ title }) => title);

  const save = async (chapterId: Id<"chapters">, doc: string, baseVersion: number) =>
    await author.as.mutation(api.chapters.save, { chapterId, doc, baseVersion });
  const body = async (chapterId: Id<"chapters">) =>
    await author.as.query(api.chapters.getBody, { chapterId });
  /** 최신 것부터. */
  const versions = async (chapterId: Id<"chapters">, numItems = 100) =>
    (
      await author.as.query(api.chapterOps.listVersions, {
        chapterId,
        paginationOpts: { numItems, cursor: null },
      })
    ).page;
  const versionId = async (chapterId: Id<"chapters">, version: number) =>
    (await versions(chapterId)).find((row) => row.version === version)!._id;

  const addImages = async (count: number, project = projectId) =>
    await t.run(
      async ({ db }) =>
        await Promise.all(
          Array.from({ length: count }, async () => {
            const file = { projectId: project, kind: "image", contentType: "image/png" } as const;
            const fileId = await db.insert("files", {
              ...{ ...file, ownerId: author.id, pathname: "files/x.png", byteSize: 1 },
              ...{ uploadExpiresAt: 0, state: { kind: "stored", etag: "x" } },
            });
            return await db.insert("assets", {
              ...{ ...file, fileId, uploadFileId: fileId, orphanedAt: NOW },
            });
          }),
        ),
    );
  const deleteAsset = async (assetId: Id<"assets">) => {
    await t.run(async ({ db }) => {
      await db.delete("assets", assetId);
    });
  };
  /** `holderId` 가 보이는 에셋. */
  const shownBy = async (holderId: Doc<"assetRefs">["holderId"]) =>
    await t.run(async ({ db }) =>
      (
        await db
          .query("assetRefs")
          .withIndex("by_holder", (q) => q.eq("holderId", holderId))
          .take(1000)
      ).map(({ assetId }) => assetId),
    );

  const projectVersion = async () =>
    await t.run(async ({ db }) => {
      const revision = await db
        .query("projectRevisions")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .unique();
      return revision!.projectVersion;
    });
  /** 복원이 바꿀 수 있는 모든 행. */
  const rows = async () =>
    await t.run(async ({ db }) => ({
      chapters: await db.query("chapters").take(100),
      versions: await db.query("chapterVersions").take(100),
      bodies: await db.query("chapterBodies").take(100),
      refs: await db.query("assetRefs").take(100),
      revisions: await db.query("projectRevisions").take(100),
    }));
  return {
    ...{ t, author, projectId, newProject, create, move, list, titles },
    ...{ save, body, versions, versionId, addImages, deleteAsset, shownBy },
    ...{ projectVersion, rows },
  };
}

const notFound = { data: { code: "not-found" } };

describe("chapterOps.move", () => {
  it("다른 챕터의 뒤나 맨 앞으로 옮기고 그 챕터의 행만 고친다. projectVersion 이 1씩 오른다", async () => {
    const { create, move, list, titles, projectVersion } = await setUp();
    const [first, second, third] = [await create("1"), await create("2"), await create("3")];
    const before = await list();
    const startVersion = await projectVersion();

    await move(first, second);
    expect(await titles()).toEqual(["2", "1", "3"]);
    await move(first, third);
    expect(await titles()).toEqual(["2", "3", "1"]);
    await move(first, null);
    expect(await titles()).toEqual(["1", "2", "3"]);

    expect((await list()).slice(1)).toEqual(before.slice(1));
    expect(await projectVersion()).toBe(startVersion + 3);
  });

  it("이미 그 자리이거나 자기 뒤로 옮기면 아무것도 쓰지 않는다", async () => {
    const { create, move, rows } = await setUp();
    const [first, second] = [await create("1"), await create("2")];
    const before = await rows();

    await move(first, null);
    await move(second, first);
    await move(second, second);

    expect(await rows()).toEqual(before);
  });

  it("자기 것이라도 다른 프로젝트의 챕터 뒤로는 옮기지 못한다", async () => {
    const { newProject, create, move, rows } = await setUp();
    const mine = await create("1");
    const other = await create("다른 책", await newProject());
    const before = await rows();

    await expect(move(mine, other)).rejects.toMatchObject(notFound);

    expect(await rows()).toEqual(before);
  });

  it("어떤 순서로 옮겨도 목록에서 빼서 끼운 것과 같다", async () => {
    await assert(
      property(array(tuple(nat(5), nat(6)), { maxLength: 12 }), async (moves) => {
        const { create, move, list } = await setUp();
        let expected: Id<"chapters">[] = [];
        for (let index = 0; index < 6; index += 1) {
          expected.push(await create(`${index}`));
        }
        for (const [at, to] of moves) {
          const target = expected[at]!;
          const after = [null, ...expected][to]!;
          await move(target, after);
          if (after !== target) {
            const rest = expected.filter((id) => id !== target);
            expected = rest.toSpliced(after ? rest.indexOf(after) + 1 : 0, 0, target);
          }
        }
        expect((await list()).map(({ _id }) => _id)).toEqual(expected);
      }),
      { numRuns: 50 },
    );
  });

  it("같은 자리에 계속 끼워 간격이 다 차도 순서가 맞고 projectVersion 은 1씩 오른다", async () => {
    const { create, move, list, projectVersion } = await setUp();
    const expected: Id<"chapters">[] = [];
    for (let index = 0; index < 5; index += 1) {
      expected.push(await create(`${index}`));
    }
    const startVersion = await projectVersion();
    // 간격은 옮길 때마다 반씩 줄어 50번쯤이면 다 찬다.
    for (let moves = 0; moves < 200; moves += 1) {
      const target = expected.pop()!;
      await move(target, expected[0]!);
      expected.splice(1, 0, target);
      expect((await list()).map(({ _id }) => _id)).toEqual(expected);
    }

    expect(await projectVersion()).toBe(startVersion + 200);
  });

  it("챕터가 8 192개인 책에서 간격이 다 차면 가까운 챕터만 다시 펴고 한도 안에 든다", async () => {
    const { t, author, projectId, list } = await setUp();
    const anchorPosition = 4096 * 1024;
    await t.run(async ({ db }) => {
      for (let index = 1; index <= 8192; index += 1) {
        // 4097번째는 4096번째에 더 끼울 자리 없이 붙어 있다.
        const position = index === 4097 ? anchorPosition + 2 ** -30 : index * 1024;
        await db.insert("chapters", {
          ...{ projectId, position, isDraft: false, title: "𠮷".repeat(300) },
        });
      }
    });
    const before = await list();
    const [anchor, target] = [before[4095]!._id, before[0]!._id];

    await author.as.run(
      async (ctx) =>
        await ctx.runMutation(
          api.chapterOps.move,
          { chapterId: target, after: anchor },
          { transactionLimits: limits },
        ),
    );

    const after = await list();
    const ids = before.map(({ _id }) => _id);
    expect(after.map(({ _id }) => _id)).toEqual([
      ...ids.slice(1, 4096),
      target,
      ...ids.slice(4096),
    ]);
    // Convex 는 고치는 문서마다 조회를 하나로 센다. convex-test 는 세지 않아 고친 수로 확인한다.
    const positions = new Map(before.map(({ _id, position }) => [_id, position]));
    const moved = after.filter(({ _id, position }) => positions.get(_id) !== position);
    expect(moved.length).toBeGreaterThan(1);
    expect(moved.length).toBeLessThanOrEqual(1001);
  });
});

describe("chapterOps.split", () => {
  const whole = docOf(paragraph("앞"), paragraph("뒤"));
  const halves = { head: docOf(paragraph("앞")), tail: docOf(paragraph("뒤")) };

  it("뒤쪽 글이 제목과 초안 표시를 받은 바로 다음 챕터가 되고, 나누기 전의 글은 기록에 남는다", async () => {
    const { author, create, save, body, list, versions, projectVersion } = await setUp();
    const chapterId = await create("1화");
    await create("2화");
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
    await save(chapterId, whole, 1);
    const startVersion = await projectVersion();

    const result = await author.as.mutation(api.chapterOps.split, {
      ...{ chapterId, baseVersion: 2, ...halves, title: "1화 (2)" },
    });

    const chapters = await list();
    expect(chapters.map(({ title, isDraft }) => [title, isDraft])).toEqual([
      ["1화", true],
      ["1화 (2)", true],
      ["2화", false],
    ]);
    expect(result).toEqual({ stale: false, version: 3, chapterId: chapters[1]!._id });
    expect(await body(chapterId)).toMatchObject({ doc: halves.head, version: 3 });
    expect(await body(chapters[1]!._id)).toMatchObject({ doc: halves.tail, version: 1 });
    const [, before] = await versions(chapterId);
    expect(before).toMatchObject({ version: 2, source: "manual", memo: "나누기 전의 글" });
    expect(
      await author.as.query(api.chapterOps.getVersionBody, { versionId: before!._id }),
    ).toMatchObject({ doc: whole });
    expect(await projectVersion()).toBe(startVersion + 1);
  });

  it("다른 탭이 먼저 저장했으면 아무것도 쓰지 않고 현재 버전을 알린다", async () => {
    const { author, create, save, rows } = await setUp();
    const chapterId = await create("1화");
    await save(chapterId, docOf(paragraph("다른 탭")), 1);
    const before = await rows();

    const result = await author.as.mutation(api.chapterOps.split, {
      ...{ chapterId, baseVersion: 1, ...halves, title: "새 챕터" },
    });

    expect(result).toEqual({ stale: true, version: 2 });
    expect(await rows()).toEqual(before);
  });

  it.each([
    { name: "앞쪽", code: "unknown-node", bodies: { ...halves, head: docOf({ type: "없음" }) } },
    { name: "뒤쪽", code: "unknown-node", bodies: { ...halves, tail: docOf({ type: "없음" }) } },
  ])("$name 글을 저장할 수 없으면 둘 다 그대로다", async ({ code, bodies }) => {
    const { author, create, rows } = await setUp();
    const chapterId = await create("1화");
    const before = await rows();

    await expect(
      author.as.mutation(api.chapterOps.split, {
        ...{ chapterId, baseVersion: 1, ...bodies, title: "새 챕터" },
      }),
    ).rejects.toMatchObject({ data: { code } });

    expect(await rows()).toEqual(before);
  });

  it("이미지는 보이는 챕터의 것이 되고 나누기 전의 기록에서도 이어진다", async () => {
    const { author, create, save, versions, addImages, shownBy } = await setUp();
    const [first, second] = await addImages(2);
    const chapterId = await create("1화");
    await save(chapterId, docOf(image(first!), image(second!)), 1);

    const result = await author.as.mutation(api.chapterOps.split, {
      ...{ chapterId, baseVersion: 2, title: "뒤" },
      ...{ head: docOf(image(first!)), tail: docOf(image(second!)) },
    });

    expect(await shownBy(chapterId)).toEqual([first]);
    expect(await shownBy(result.stale ? chapterId : result.chapterId)).toEqual([second]);
    const [, before] = await versions(chapterId);
    expect(new Set(await shownBy(before!._id))).toEqual(new Set([first, second]));
  });
});

describe("chapterOps.merge", () => {
  const setUpTwo = async () => {
    const book = await setUp();
    const into = await book.create("1화");
    const chapterId = await book.create("2화");
    const merge = async () =>
      await book.author.as.mutation(api.chapterOps.merge, { chapterId, into });
    return { ...book, into, chapterId, merge };
  };

  it("두 글이 순서대로 이어지고 합친 챕터는 목록에서 빠진다", async () => {
    const { into, chapterId, merge, save, body, titles, create, projectVersion } = await setUpTwo();
    await create("3화");
    await save(into, docOf(paragraph("하나")), 1);
    await save(chapterId, docOf(paragraph("둘")), 1);
    const startVersion = await projectVersion();

    const result = await merge();

    expect(await titles()).toEqual(["1화", "3화"]);
    const merged = await body(into);
    expect(JSON.parse(merged.doc)).toEqual(JSON.parse(docOf(paragraph("하나"), paragraph("둘"))));
    expect(result).toEqual({ version: merged.version, at: 1 });
    await expect(body(chapterId)).rejects.toMatchObject(notFound);
    expect(await projectVersion()).toBe(startVersion + 1);
  });

  it("합치기 전의 두 글과 합친 챕터의 기록을 앞 챕터의 기록에서 되돌린다", async () => {
    const { t, author, into, chapterId, merge, save, body, versions } = await setUpTwo();
    const named = docOf(paragraph("둘의 초고"));
    await save(into, docOf(paragraph("하나")), 1);
    await author.as.mutation(api.chapters.saveManual, {
      ...{ chapterId, doc: named, baseVersion: 1, memo: "초고" },
    });
    await save(chapterId, docOf(paragraph("둘")), 2);

    const { version } = await merge();
    // 지운 챕터의 정리가 옮긴 기록을 건드리지 않는다.
    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.cleanup.chapters.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const history = await versions(into);
    expect(history[0]).toMatchObject({ version, source: "autosave" });
    expect(history[0]).not.toHaveProperty("supersededAt");
    expect(history.slice(1).every(({ supersededAt }) => supersededAt !== undefined)).toBe(true);
    expect(new Set(history.map((row) => row.version)).size).toBe(history.length);
    const textOf = async (memo: string) => {
      const { _id } = history.find((row) => row.memo === memo)!;
      return (await author.as.query(api.chapterOps.getVersionBody, { versionId: _id })).doc;
    };
    expect(await textOf("합치기 전의 글")).toBe(docOf(paragraph("하나")));
    expect(await textOf("『2화』 합치기 전의 글")).toBe(docOf(paragraph("둘")));
    expect(await textOf("초고")).toBe(named);

    const versionId = history.find(({ memo }) => memo === "합치기 전의 글")!._id;
    await author.as.mutation(api.chapterOps.restore, { versionId, baseVersion: version });
    expect(await body(into)).toMatchObject({ doc: docOf(paragraph("하나")) });
  });

  it("합친 챕터의 찾아 바꾸기 전 글도 앞 챕터의 기록으로 남는다", async () => {
    const { author, into, chapterId, merge, save, versions } = await setUpTwo();
    const before = docOf(paragraph("바꾸기 전"));
    await save(chapterId, before, 1);
    await author.as.mutation(api.bookText.replace, {
      ...{ chapterId, doc: docOf(paragraph("바꾼 뒤")), baseVersion: 2 },
    });

    await merge();

    const kept = (await versions(into)).find(({ source }) => source === "pre-replace")!;
    const { doc } = await author.as.query(api.chapterOps.getVersionBody, { versionId: kept._id });
    expect(doc).toBe(before);
  });

  it("각주의 id 와 번호가 겹치지 않고 이미지는 앞 챕터의 것이 된다", async () => {
    const { t, into, chapterId, merge, save, body, addImages, shownBy } = await setUpTwo();
    const [first, second] = await addImages(2);
    const noted = (text: string, src: string) =>
      docOf(
        {
          type: "paragraph",
          content: [
            { type: "text", text },
            { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "n1" } }] },
          ],
        },
        image(src),
        { type: "footnote_block", attrs: { id: "n1" }, content: [paragraph(`${text}의 주`)] },
      );
    await save(into, noted("하나", first!), 1);
    await save(chapterId, noted("둘", second!), 1);

    await merge();

    const { content } = JSON.parse((await body(into)).doc);
    const notes = content.filter(({ type }: { type: string }) => type === "footnote_block");
    const references = [content[0], content[2]].map(({ content: [, mark] }) => [
      mark.text,
      mark.marks[0].attrs.id,
    ]);
    expect(references.map(([text]) => text)).toEqual(["1", "2"]);
    expect(references.map(([, id]) => id)).toEqual(
      notes.map(({ attrs }: { attrs: { id: string } }) => attrs.id),
    );
    expect(new Set(references.map(([, id]) => id)).size).toBe(2);
    expect(new Set(await shownBy(into))).toEqual(new Set([first, second]));
    expect(await shownBy(chapterId)).toEqual([]);
    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.cleanup.orphans.run, {});
    expect(await t.run(async ({ db }) => await db.get("assets", second!))).not.toBeNull();
  });

  it.each([
    [true, false],
    [false, true],
  ])("하나라도 초안이면 초안이 된다(앞 %s, 뒤 %s)", async (first, second) => {
    const { author, into, chapterId, merge, list } = await setUpTwo();
    await author.as.mutation(api.chapters.setDraft, { chapterId: into, isDraft: first });
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: second });

    await merge();

    expect(await list()).toMatchObject([{ isDraft: true }]);
  });

  it("바로 앞 챕터가 아니면 아무것도 쓰지 않는다", async () => {
    const { author, into, chapterId, move, create, merge, rows } = await setUpTwo();
    await move(await create("사이"), into);
    const before = await rows();

    await expect(merge()).rejects.toMatchObject({ data: { code: "chapter-moved" } });
    await expect(
      author.as.mutation(api.chapterOps.merge, { chapterId: into, into: chapterId }),
    ).rejects.toMatchObject({ data: { code: "chapter-moved" } });

    expect(await rows()).toEqual(before);
  });

  it("합친 글이 챕터 상한을 넘으면 아무것도 바꾸지 않는다", async () => {
    const { into, chapterId, merge, save, rows } = await setUpTwo();
    await save(into, docOf(paragraph("가".repeat(150_000))), 1);
    await save(chapterId, docOf(paragraph("나".repeat(150_000))), 1);
    const before = await rows();

    await expect(merge()).rejects.toMatchObject({ data: { code: "text-too-long" } });

    expect(await rows()).toEqual(before);
  });

  it("합친 글의 이미지가 상한을 넘으면 아무것도 바꾸지 않는다", async () => {
    const { into, chapterId, merge, save, addImages, rows } = await setUpTwo();
    const images = await addImages(501);
    await save(into, docOf(...images.slice(0, 250).map((src) => image(src))), 1);
    await save(chapterId, docOf(...images.slice(250).map((src) => image(src))), 1);
    const before = await rows();

    await expect(merge()).rejects.toMatchObject({ data: { code: "too-many-images" } });

    expect(await rows()).toEqual(before);
  });

  it("이미지가 250장씩인 두 챕터와 기록 300개도 한도 안에서 합친다", async () => {
    const { t, author, projectId, into, chapterId, save, addImages, versions, shownBy } =
      await setUpTwo();
    const images = await addImages(500);
    await save(into, docOf(...images.slice(0, 250).map((src) => image(src))), 1);
    await t.run(async ({ db }) => {
      for (let version = 2; version <= 300; version += 1) {
        const bodyId = await db.insert("chapterBodies", { projectId, doc: docOf(paragraph("옛")) });
        await db.insert("chapterVersions", {
          ...{ projectId, chapterId, version, bodyId, docSchemaVersion: 1, wordCount: 1 },
          ...{ savedAt: NOW, source: "manual", supersededAt: NOW },
        });
      }
    });
    await save(chapterId, docOf(...images.slice(250).map((src) => image(src))), 300);

    await author.as.run(
      async (ctx) =>
        await ctx.runMutation(
          api.chapterOps.merge,
          { chapterId, into },
          { transactionLimits: limits },
        ),
    );

    expect(await shownBy(into)).toHaveLength(500);
    // 앞 챕터의 둘, 옮긴 300개, 합친 글.
    expect((await versions(into, 400)).length).toBe(303);
  });
});

describe("버전 기록", () => {
  it("최신 버전부터 한 쪽씩 주고 옛 본문을 미리 본다", async () => {
    const { author, create, save, versions, versionId } = await setUp();
    const chapterId = await create("1화");
    await save(chapterId, docOf(paragraph("둘")), 1);
    await author.as.mutation(api.chapters.saveManual, {
      ...{ chapterId, doc: docOf(paragraph("셋")), baseVersion: 2, memo: "초고" },
    });

    expect(await versions(chapterId, 2)).toMatchObject([
      { version: 3, source: "manual", memo: "초고" },
      { version: 2, source: "autosave", supersededAt: expect.any(Number) },
    ]);
    expect(
      await author.as.query(api.chapterOps.getVersionBody, {
        versionId: await versionId(chapterId, 2),
      }),
    ).toEqual({ doc: docOf(paragraph("둘")), docSchemaVersion: 2 });
  });

  it("지운 챕터의 버전은 남아 있어도 보거나 되살릴 수 없다", async () => {
    const { author, create, versionId, rows } = await setUp();
    const chapterId = await create("1화");
    const version = await versionId(chapterId, 1);
    await author.as.mutation(api.chapters.remove, { chapterId });
    const before = await rows();
    expect(before.versions).toHaveLength(1);

    const calls = [
      author.as.query(api.chapterOps.getVersionBody, { versionId: version }),
      author.as.mutation(api.chapterOps.restore, { versionId: version, baseVersion: 1 }),
      author.as.mutation(api.chapterOps.restoreAsNew, { versionId: version }),
    ];
    for (const call of calls) {
      await expect(call).rejects.toMatchObject(notFound);
    }

    expect(await rows()).toEqual(before);
  });
});

describe("chapterOps.restore", () => {
  it("챕터가 옛 본문이 되고 지금 본문은 지워지지 않는 기록으로 남는다", async () => {
    const { t, author, create, save, body, versions, versionId, addImages, shownBy, ...book } =
      await setUp();
    const [shown] = await addImages(1);
    const chapterId = await create("1화");
    const old = docOf(paragraph("옛 본문"));
    const latest = docOf(paragraph("지금 본문"), image(shown!));
    await save(chapterId, old, 1);
    await save(chapterId, latest, 2);
    const startVersion = await book.projectVersion();

    const result = await author.as.mutation(api.chapterOps.restore, {
      versionId: await versionId(chapterId, 2),
      baseVersion: 3,
    });

    expect(result).toEqual({ stale: false, version: 4, omittedImages: 0 });
    expect(await body(chapterId)).toMatchObject({ doc: old, version: 4 });
    const [restored, replaced] = await versions(chapterId);
    expect(restored).toMatchObject({ version: 4, source: "manual" });
    expect(replaced).toMatchObject({ version: 3, source: "manual" });
    expect(replaced!.supersededAt).toBe(restored!.savedAt);
    expect(
      await author.as.query(api.chapterOps.getVersionBody, { versionId: replaced!._id }),
    ).toMatchObject({ doc: latest });
    expect(await book.projectVersion()).toBe(startVersion + 1);

    // 기록에만 남은 이미지도 고아가 되지 않는다.
    expect(await shownBy(chapterId)).toEqual([]);
    expect(await shownBy(replaced!._id)).toEqual([shown]);
    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.cleanup.orphans.run, {});
    expect(await t.run(async ({ db }) => await db.get("assets", shown!))).not.toBeNull();
  });

  it("지금 본문이 수동 저장이면 그 메모와 참조를 그대로 둔다", async () => {
    const { author, create, versions, versionId, addImages, shownBy } = await setUp();
    const [shown] = await addImages(1);
    const chapterId = await create("1화");
    await author.as.mutation(api.chapters.saveManual, {
      ...{ chapterId, doc: docOf(image(shown!)), baseVersion: 1, memo: "초고" },
    });

    await author.as.mutation(api.chapterOps.restore, {
      versionId: await versionId(chapterId, 1),
      baseVersion: 2,
    });

    const [, replaced] = await versions(chapterId);
    expect(replaced).toMatchObject({ version: 2, source: "manual", memo: "초고" });
    expect(await shownBy(replaced!._id)).toEqual([shown]);
  });

  it("다른 탭이 먼저 저장했으면 아무것도 쓰지 않고 현재 버전을 알린다", async () => {
    const { author, create, save, versionId, rows } = await setUp();
    const chapterId = await create("1화");
    await save(chapterId, docOf(paragraph("다른 탭")), 1);
    const before = await rows();

    const result = await author.as.mutation(api.chapterOps.restore, {
      versionId: await versionId(chapterId, 1),
      baseVersion: 1,
    });

    expect(result).toEqual({ stale: true, version: 2, omittedImages: 0 });
    expect(await rows()).toEqual(before);
  });

  it("이미지가 500장씩인 자동 저장을 서로 바꾸는 복원도 한도 안에 든다", async () => {
    const { author, create, save, versionId, addImages, shownBy } = await setUp();
    const chapterId = await create("1화");
    const [old, latest] = [await addImages(500), await addImages(500)];
    await save(chapterId, docOf(...old.map((src) => image(src))), 1);
    await save(chapterId, docOf(...latest.map((src) => image(src))), 2);
    const args = { versionId: await versionId(chapterId, 2), baseVersion: 3 };

    await author.as.run(
      async (ctx) =>
        await ctx.runMutation(api.chapterOps.restore, args, { transactionLimits: limits }),
    );

    expect(new Set(await shownBy(chapterId))).toEqual(new Set(old));
    expect(new Set(await shownBy(await versionId(chapterId, 3)))).toEqual(new Set(latest));
  });
});

describe("chapterOps.restoreAsNew", () => {
  it("책 끝에 원래 제목과 초안 표시를 가진 챕터가 생기고 원래 챕터는 그대로다", async () => {
    const { author, create, save, body, list, versions, versionId, projectVersion } = await setUp();
    const chapterId = await create("1화");
    await create("2화");
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
    await save(chapterId, docOf(paragraph("옛 본문")), 1);
    await save(chapterId, docOf(paragraph("지금 본문")), 2);
    const before = [await list(), await body(chapterId), await versions(chapterId)] as const;
    const startVersion = await projectVersion();

    const result = await author.as.mutation(api.chapterOps.restoreAsNew, {
      versionId: await versionId(chapterId, 2),
    });

    expect(result.omittedImages).toBe(0);
    const chapters = await list();
    expect(chapters.slice(0, 2)).toEqual(before[0]);
    expect(chapters.slice(2)).toMatchObject([
      { _id: result.chapterId, title: "1화", isDraft: true },
    ]);
    expect([await body(chapterId), await versions(chapterId)]).toEqual(before.slice(1));
    expect(await body(result.chapterId)).toMatchObject({
      doc: docOf(paragraph("옛 본문")),
      version: 1,
    });
    expect(await versions(result.chapterId)).toMatchObject([{ source: "manual" }]);
    expect(await projectVersion()).toBe(startVersion + 1);
  });
});

describe("복원한 본문의 검사", () => {
  /** 저장할 때의 검사를 거치지 않은 옛 버전 1과 현재 버전 2가 있는 챕터. */
  const setUpOld = async (doc: string, docSchemaVersion = 1) => {
    const book = await setUp();
    const { t, author, create, save, versionId } = book;
    const chapterId = await create("1화");
    await save(chapterId, docOf(paragraph("지금 본문")), 1);
    const old = await versionId(chapterId, 1);
    await t.run(async ({ db }) => {
      const { bodyId } = (await db.get("chapterVersions", old))!;
      await db.patch("chapterBodies", bodyId, { doc });
      await db.patch("chapterVersions", old, { docSchemaVersion });
    });
    const restorers = {
      restore: async () => ({
        chapterId,
        ...(await author.as.mutation(api.chapterOps.restore, { versionId: old, baseVersion: 2 })),
      }),
      restoreAsNew: async () =>
        await author.as.mutation(api.chapterOps.restoreAsNew, { versionId: old }),
    };
    return { ...book, chapterId, restorers };
  };
  const both = ["restore", "restoreAsNew"] as const;

  it.each(
    both.flatMap((name) => [
      { name, code: "unknown-node", doc: docOf({ type: "비밀 원고" }), version: 1 },
      { name, code: "newer-schema-version", doc: docOf(paragraph("비밀 원고")), version: 3 },
    ]),
  )(
    "$name 은 $code 인 본문을 거절하고 아무것도 쓰지 않는다",
    async ({ name, code, doc, version }) => {
      const { restorers, rows } = await setUpOld(doc, version);
      const before = await rows();

      const [result] = await Promise.allSettled([restorers[name]()]);

      const error = result.status === "rejected" ? result.reason : undefined;
      expect(error?.data.code).toBe(code);
      expect(String(error)).not.toContain("원고");
      expect(await rows()).toEqual(before);
    },
  );

  it.each(both)("%s 는 지워진 이미지를 캡션만 남기고 빼며 그 수를 알린다", async (name) => {
    const { t, author, restorers, addImages, deleteAsset, newProject, body, shownBy } =
      await setUpOld("");
    const [kept, deleted] = await addImages(2);
    const [foreign] = await addImages(1, await newProject());
    await deleteAsset(deleted!);
    const doc = docOf(paragraph("글"), image(kept!, "남은 그림"), image(deleted!, "없어진 그림"), {
      type: "blockquote",
      content: [image(deleted!), image(foreign!)],
    });
    await t.run(async ({ db }) => {
      const [old] = await db.query("chapterBodies").take(1);
      await db.patch("chapterBodies", old!._id, { doc });
    });

    const { chapterId, omittedImages } = await restorers[name]();

    expect(omittedImages).toBe(2);
    expect(JSON.parse((await body(chapterId)).doc)).toEqual(
      JSON.parse(
        docOf(paragraph("글"), image(kept!, "남은 그림"), paragraph("없어진 그림"), {
          type: "blockquote",
          content: [{ type: "paragraph" }, { type: "paragraph" }],
        }),
      ),
    );
    expect(await shownBy(chapterId)).toEqual([kept]);
    // 평범한 저장은 여전히 거절한다.
    await expect(
      author.as.mutation(api.chapters.save, {
        chapterId,
        doc,
        baseVersion: name === "restore" ? 3 : 1,
      }),
    ).rejects.toMatchObject({ data: { code: "image-not-found" } });
  });
});
