// biome-ignore-all lint/performance/noAwaitInLoops: 편집은 앞 편집의 결과에 차례로 한다

import { type BookTocEntry, flattenToc, nestToc } from "@epub/epub";
import { array, assert, constantFrom, nat, property, record } from "fast-check";
import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { type FlatTocEntry, getToc, saveToc, toFlatToc } from "../convex/lib/toc.js";
import { twoAuthors } from "./fixtures.js";

const link = (title: string, chapter: number, ...children: BookTocEntry[]): BookTocEntry => ({
  title,
  chapter,
  children,
});
const heading = (title: string, ...children: BookTocEntry[]): BookTocEntry => ({ title, children });

const headed = (...headings: string[]) =>
  JSON.stringify({
    type: "doc",
    content: [
      ...headings.map((text) => ({
        ...{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] },
      })),
      { type: "paragraph", content: [{ type: "text", text: "글" }] },
    ],
  });

/** 제목이 `titles` 인 챕터가 있고 목차가 `toc` 인 책. */
async function setUp(titles: readonly string[], toc?: readonly BookTocEntry[]) {
  const { t, author } = await twoAuthors();
  const projectId = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const create = async (title: string) =>
    await author.as.mutation(api.chapters.create, { projectId, title });
  const ids: Id<"chapters">[] = [];
  for (const title of titles) {
    ids.push(await create(title));
  }
  const save = async (entries: readonly FlatTocEntry[]) =>
    await t.run(async (ctx) => {
      await saveToc(ctx, projectId, entries);
    });
  if (toc !== undefined) {
    await save(flattenToc(toc));
  }

  const chapters = async () => await author.as.query(api.chapters.list, { projectId });
  const stored = async () => await t.run(async (ctx) => await getToc(ctx, projectId));
  /** 내보내기가 받을 `Book.toc`. */
  const bookToc = async ({ includeDrafts = false } = {}) => {
    const all = (await chapters()).map(({ _id, title, isDraft }) => ({
      chapterId: _id,
      title,
      isDraft,
    }));
    return nestToc(toFlatToc((await stored())?.entries ?? [], all, { includeDrafts }));
  };
  const move = async (chapterId: Id<"chapters">, after: Id<"chapters"> | null) =>
    await author.as.mutation(api.chapterOps.move, { chapterId, after });
  const remove = async (chapterId: Id<"chapters">) =>
    await author.as.mutation(api.chapters.remove, { chapterId });
  /** 본문이 `head` 와 `tail` 의 제목들인 챕터를 나눈다. */
  const split = async (
    chapterId: Id<"chapters">,
    title: string,
    headings: { head: string[]; tail: string[] },
  ) =>
    await author.as.mutation(api.chapterOps.split, {
      ...{ chapterId, baseVersion: 1, title },
      ...{ head: headed(...headings.head), tail: headed(...headings.tail) },
    });
  const merge = async (
    chapterId: Id<"chapters">,
    into: Id<"chapters">,
    headings: string[] = [],
  ) => {
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, baseVersion: 1, doc: headed(...headings) },
    });
    await author.as.mutation(api.chapterOps.merge, { chapterId, into });
  };
  const setDraft = async (chapterId: Id<"chapters">) =>
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
  const projectVersion = async () =>
    await t.run(async ({ db }) => (await db.query("projectRevisions").unique())!.projectVersion);
  return {
    ...{ author, projectId, ids, create, save, chapters, stored, bookToc },
    ...{ move, remove, split, merge, setDraft, projectVersion },
  };
}

const partTitles = ["표지 뒤", "1화", "2화", "3화"];
/** 「표지 뒤」는 목차에 없고, 2화는 절마다 항목이 있다. */
const parts = [
  heading("1부", link("1화", 1), link("둘째 이야기", 2, link("2-1", 2), link("2-2", 2))),
  heading("2부", heading("상", link("3화", 3))),
];

describe("목차 저장", () => {
  it("중첩 목차를 저장하고 Book.toc 로 바꾸면 그대로이고 projectVersion 이 1 오른다", async () => {
    const { save, bookToc, projectVersion } = await setUp(partTitles, [link("옛 목차", 0)]);
    const before = await projectVersion();

    await save(flattenToc(parts));

    expect(await bookToc()).toEqual(parts);
    expect(await projectVersion()).toBe(before + 1);
  });

  it("Convex 의 중첩 한도(16)보다 깊은 100단계 목차도 그대로다", async () => {
    let toc = [link("1화", 0)];
    for (let level = 1; level < 100; level += 1) {
      toc = [heading(`${level}`, ...toc)];
    }
    const { bookToc } = await setUp(["1화"], toc);

    expect(await bookToc()).toEqual(toc);
  });

  it("챕터를 가리키는 항목이 없으면 목차가 없는 책이 된다", async () => {
    const { save, stored } = await setUp(["1화"], [link("1화", 0)]);

    await save([{ title: "묶는 제목", depth: 0 }]);

    expect(await stored()).toBeNull();
  });

  it.each<[string, string, FlatTocEntry[]]>([
    ["없는 챕터", "invalid-toc", [{ title: "", depth: 0, chapter: 1 }]],
    ["음수 챕터", "invalid-toc", [{ title: "", depth: 0, chapter: -1 }]],
    ["0 이 아닌 첫 깊이", "invalid-toc", [{ title: "", depth: 1, chapter: 0 }]],
    [
      "두 단계 뛰는 깊이",
      "invalid-toc",
      [
        { title: "", depth: 0, chapter: 0 },
        { title: "", depth: 2, chapter: 0 },
      ],
    ],
    ["정수가 아닌 깊이", "invalid-toc", [{ title: "", depth: Number.NaN, chapter: 0 }]],
    [
      "101단계",
      "invalid-toc",
      Array.from({ length: 101 }, (_, depth) => ({ title: "", depth, chapter: 0 })),
    ],
    [
      "8 193개",
      "toc-too-large",
      Array.from({ length: 8193 }, () => ({ title: "1화", depth: 0, chapter: 0 })),
    ],
    [
      "512 KiB 를 넘는 제목",
      "toc-too-large",
      Array.from({ length: 600 }, () => ({ title: "가".repeat(300), depth: 0, chapter: 0 })),
    ],
  ])("%s 는 %s 로 거절하고 앞의 목차를 남긴다", async (_, code, toc) => {
    const { save, stored, projectVersion } = await setUp(["1화"], [link("1화", 0)]);
    const before = [await stored(), await projectVersion()];

    await expect(save(toc)).rejects.toMatchObject({ data: { code } });

    expect([await stored(), await projectVersion()]).toEqual(before);
  });

  it("제목이 챕터 제목과 같은 항목은 8 192개까지 담긴다", async () => {
    const { save, stored } = await setUp(["1화"]);

    await save(Array.from({ length: 8192 }, () => ({ title: "1화", depth: 0, chapter: 0 })));

    expect((await stored())?.entries).toHaveLength(8192);
  });
});

describe("챕터를 고친 뒤의 목차", () => {
  it("목차가 없는 책은 챕터를 만들고 옮기고 지워도 없다", async () => {
    const { ids, create, move, remove, stored } = await setUp(["1화", "2화"]);

    await create("3화");
    await move(ids[0]!, ids[1]!);
    await remove(ids[1]!);

    expect(await stored()).toBeNull();
  });

  it("이름을 바꾸면 챕터 제목을 쓰던 항목만 따라간다", async () => {
    const { author, ids, bookToc } = await setUp(partTitles, parts);

    await author.as.mutation(api.chapters.rename, { chapterId: ids[1]!, title: "첫 화" });
    await author.as.mutation(api.chapters.rename, { chapterId: ids[2]!, title: "둘째 화" });

    expect(await bookToc()).toEqual([
      heading("1부", link("첫 화", 1), ...parts[0]!.children.slice(1)),
      parts[1],
    ]);
  });

  it("새 챕터는 마지막 챕터의 항목 뒤에 들어간다", async () => {
    const { create, bookToc } = await setUp(partTitles, parts);

    await create("4화");

    expect(await bookToc()).toEqual([
      parts[0],
      heading("2부", heading("상", link("3화", 3), link("4화", 4))),
    ]);
  });

  it("옮긴 챕터의 항목은 절까지 함께 새 앞 챕터의 뒤로 간다", async () => {
    const { ids, move, bookToc } = await setUp(partTitles, parts);

    await move(ids[2]!, ids[3]!);

    expect(await bookToc()).toEqual([
      heading("1부", link("1화", 1)),
      heading(
        "2부",
        heading("상", link("3화", 2), link("둘째 이야기", 3, link("2-1", 3), link("2-2", 3))),
      ),
    ]);
  });

  it("앞 챕터가 목차에 없으면 그 앞의 것을, 아무것도 없으면 맨 앞을 쓴다", async () => {
    const { ids, move, bookToc } = await setUp(partTitles, parts);

    await move(ids[3]!, ids[0]!);

    expect(await bookToc()).toEqual([
      link("3화", 1),
      heading("1부", link("1화", 2), link("둘째 이야기", 3, link("2-1", 3), link("2-2", 3))),
    ]);
  });

  it("묶는 챕터 바로 뒤로 옮기면 그 묶음의 첫 항목이 되고, 묶는 챕터를 옮기면 묶는 제목이 남는다", async () => {
    const { ids, move, bookToc } = await setUp(
      ["1부", "1화", "2화"],
      [link("1부", 0, link("1화", 1)), link("2화", 2)],
    );

    await move(ids[2]!, ids[0]!);
    expect(await bookToc()).toEqual([link("1부", 0, link("2화", 1), link("1화", 2))]);

    await move(ids[0]!, ids[1]!);
    expect(await bookToc()).toEqual([
      heading("1부", link("2화", 0), link("1화", 1), link("1부", 2)),
    ]);
  });

  it("묶음 안에서 맨 앞으로 옮긴 챕터는 그 묶음에 남는다", async () => {
    const { ids, move, bookToc } = await setUp(
      ["가", "나", "다", "라"],
      [heading("1부", link("가", 0), link("나", 1)), heading("2부", link("다", 2), link("라", 3))],
    );

    await move(ids[3]!, ids[1]!);
    await move(ids[1]!, null);

    expect(await bookToc()).toEqual([
      heading("1부", link("나", 0), link("가", 1)),
      heading("2부", link("라", 2), link("다", 3)),
    ]);
  });

  it("묶는 챕터를 부 밖으로 옮기면 그 챕터의 절도 함께 간다", async () => {
    const { ids, move, bookToc } = await setUp(
      ["1장", "1.2", "끝"],
      [link("1장", 0, link("1.1", 0), link("1.2", 1)), link("끝", 2)],
    );

    await move(ids[0]!, ids[2]!);

    expect(await bookToc()).toEqual([
      heading("1장", link("1.2", 0)),
      link("끝", 1),
      link("1장", 2, link("1.1", 2)),
    ]);
  });

  it("목차가 두 번 가리킨 챕터 뒤로 옮기면 처음 가리킨 항목 뒤로 간다", async () => {
    const { ids, move, bookToc } = await setUp(
      ["가", "나", "다"],
      [link("가", 0), link("가의 절", 0), link("나", 1), link("다", 2), link("가 다시", 0)],
    );

    await move(ids[2]!, ids[0]!);

    expect(await bookToc()).toEqual([
      ...[link("가", 0), link("가의 절", 0), link("다", 1), link("나", 2), link("가 다시", 0)],
    ]);
  });

  it("깊은 곳으로 옮겨도 100단계를 넘지 않는다", async () => {
    let deep = [link("바닥", 0)];
    for (let level = 1; level < 100; level += 1) {
      deep = [heading(`${level}`, ...deep)];
    }
    const { ids, move, stored } = await setUp(
      ["바닥", "1화", "2화"],
      [...deep, link("1화", 1), link("2화", 2, link("2-1", 2))],
    );

    await move(ids[2]!, ids[0]!);

    expect((await stored())!.entries.map(({ depth }) => depth).slice(-4)).toEqual([99, 99, 99, 0]);
  });

  it("지운 챕터의 항목은 빠지고, 다른 챕터를 묶던 항목은 묶는 제목으로 남는다", async () => {
    const { ids, remove, bookToc, stored } = await setUp(
      ["1부", "1화", "2화"],
      [link("1부", 0, link("1화", 1)), link("2화", 2, link("2-1", 2))],
    );

    await remove(ids[0]!);
    expect(await bookToc()).toEqual([
      heading("1부", link("1화", 0)),
      link("2화", 1, link("2-1", 1)),
    ]);

    await remove(ids[2]!);
    expect(await bookToc()).toEqual([heading("1부", link("1화", 0))]);

    await remove(ids[1]!);
    expect(await bookToc()).toEqual([]);
    expect((await stored())?.entries).toMatchObject([{ depth: 0, title: "1부" }]);
  });

  it("나누면 절의 항목은 그 제목이 있는 챕터를 가리킨다", async () => {
    const { ids, split, bookToc } = await setUp(partTitles, parts);

    await split(ids[2]!, "2-2", { head: ["둘째  이야기", "2-1"], tail: ["2-2"] });

    expect(await bookToc()).toEqual([
      heading("1부", link("1화", 1), link("둘째 이야기", 2, link("2-1", 2), link("2-2", 3))),
      heading("2부", heading("상", link("3화", 4))),
    ]);
  });

  it("새 챕터의 제목이 목차에 없으면 원래 챕터의 항목 뒤에 넣는다", async () => {
    const { ids, split, bookToc } = await setUp(partTitles, parts);

    await split(ids[2]!, "2화 (2)", { head: ["2-1", "2-2"], tail: [] });

    expect(await bookToc()).toEqual([
      heading(
        "1부",
        ...[link("1화", 1), link("둘째 이야기", 2, link("2-1", 2), link("2-2", 2))],
        link("2화 (2)", 3),
      ),
      heading("2부", heading("상", link("3화", 4))),
    ]);
  });

  it("본문에서 찾지 못한 절은 앞 항목을 따라가고, 같은 제목은 차례로 짝짓는다", async () => {
    const { ids, split, bookToc } = await setUp(
      ["1화"],
      [link("1화", 0), link("막간", 0), link("막간", 0), link("그림만 있는 절", 0)],
    );

    await split(ids[0]!, "막간", { head: ["막간"], tail: ["막간"] });

    expect(await bookToc()).toEqual([
      ...[link("1화", 0), link("막간", 0), link("막간", 1), link("그림만 있는 절", 1)],
    ]);
  });

  it("본문과 차례가 다른 절도 본문에 하나뿐인 제목이면 그 챕터를 가리킨다", async () => {
    const { ids, split, bookToc } = await setUp(
      ["1화"],
      [link("1화", 0), link("뒤", 0), link("앞", 0), link("다음", 0)],
    );

    await split(ids[0]!, "뒤", { head: ["1화", "앞", "다음"], tail: ["뒤"] });

    expect(await bookToc()).toEqual([
      ...[link("1화", 0), link("뒤", 1), link("앞", 0), link("다음", 0)],
    ]);
  });

  it("공백만 다른 항목이 있으면 새 챕터의 항목을 또 넣지 않는다", async () => {
    const { ids, split, bookToc } = await setUp(["1화"], [link("1화", 0), link("둘째  밤", 0)]);

    await split(ids[0]!, "둘째 밤", { head: [], tail: ["둘째 밤"] });

    expect(await bookToc()).toEqual([link("1화", 0), link("둘째  밤", 1)]);
  });

  it("합치면 절의 항목은 앞 챕터를 가리키고, 챕터 이름만 적힌 항목은 빠진다", async () => {
    const { ids, merge, bookToc } = await setUp(partTitles, parts);

    await merge(ids[2]!, ids[1]!);
    await merge(ids[3]!, ids[1]!);

    expect(await bookToc()).toEqual([
      heading("1부", link("1화", 1), link("둘째 이야기", 1, link("2-1", 1), link("2-2", 1))),
    ]);
  });

  it("합친 챕터의 제목이 본문에 남거나 다른 챕터를 묶으면 그 항목도 남는다", async () => {
    const toc = [link("1화", 0), link("2화", 1), link("2부", 2, link("3화", 3))];
    const { ids, merge, bookToc } = await setUp(["1화", "2화", "2부", "3화"], toc);

    await merge(ids[1]!, ids[0]!, ["2화"]);
    await merge(ids[2]!, ids[0]!);

    expect(await bookToc()).toEqual([
      ...[link("1화", 0), link("2화", 0), link("2부", 0, link("3화", 1))],
    ]);
  });

  it("앞 챕터가 목차에 없으면 합친 챕터의 항목이 앞 챕터를 가리킨다", async () => {
    const { ids, merge, bookToc } = await setUp(["표지 뒤", "1화"], [link("1화", 1)]);

    await merge(ids[1]!, ids[0]!);

    expect(await bookToc()).toEqual([link("1화", 0)]);
  });

  it("목차가 없는 책은 나누고 합쳐도 없다", async () => {
    const { ids, merge, stored } = await setUp(["1화", "2화"]);

    await merge(ids[1]!, ids[0]!);
    const { ids: others, ...other } = await setUp(["1화"]);
    await other.split(others[0]!, "뒤", { head: [], tail: [] });

    expect([await stored(), await other.stored()]).toEqual([null, null]);
  });

  it("초안을 빼면 번호가 당겨지고 빈 묶음도 빠지며, 초안을 넣으면 그대로다", async () => {
    const { ids, setDraft, bookToc } = await setUp(partTitles, parts);
    await setDraft(ids[0]!);
    await setDraft(ids[3]!);

    expect(await bookToc()).toEqual([
      heading("1부", link("1화", 0), link("둘째 이야기", 1, link("2-1", 1), link("2-2", 1))),
    ]);
    expect(await bookToc({ includeDrafts: true })).toEqual(parts);
  });

  it("다른 챕터를 묶는 초안은 챕터 제목을 가진 묶는 제목으로 남는다", async () => {
    const { ids, setDraft, bookToc } = await setUp(
      ["1부", "1화"],
      [link("1부", 0, link("1화", 1))],
    );
    await setDraft(ids[0]!);

    expect(await bookToc()).toEqual([heading("1부", link("1화", 0))]);
  });
});

/** 챕터를 묶는 제목 아래에 순서대로 넣은 목차. */
const orderedToc = array(record({ up: nat(3), headings: nat(2) }), {
  minLength: 1,
  maxLength: 6,
}).map((steps) => {
  const flat: FlatTocEntry[] = [];
  let depth = 0;
  for (const [chapter, { up, headings }] of steps.entries()) {
    depth = Math.max(depth - up, 0);
    for (let count = 0; count < headings; count += 1) {
      flat.push({ title: `묶음 ${chapter}-${count}`, depth });
      depth += 1;
    }
    flat.push({ title: `${chapter}`, depth, chapter });
  }
  return { flat, count: steps.length };
});
const edits = array(
  record({
    kind: constantFrom("move" as const, "move" as const, "create" as const, "remove" as const),
    at: nat(),
    to: nat(),
  }),
  { maxLength: 8 },
);

it("어떻게 옮기고 만들고 지워도 목차가 모든 챕터를 책의 순서대로 가리킨다", async () => {
  await assert(
    property(orderedToc, edits, async ({ flat, count }, steps) => {
      const { save, chapters, create, move, remove, bookToc } = await setUp(
        Array.from({ length: count }, (_, index) => `${index}`),
      );
      await save(flat);
      for (const { kind, at, to } of steps) {
        const ids = (await chapters()).map(({ _id }) => _id);
        const target = ids[at % ids.length]!;
        if (kind === "create") {
          await create("새 챕터");
        } else if (kind === "move") {
          await move(target, [null, ...ids][to % (ids.length + 1)]!);
        } else if (ids.length > 1) {
          await remove(target);
        }
      }

      const linked = flattenToc(await bookToc()).flatMap(({ chapter }) => chapter ?? []);
      expect(linked).toEqual((await chapters()).map((_, index) => index));
    }),
    { numRuns: 60 },
  );
});
