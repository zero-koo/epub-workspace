// biome-ignore-all lint/performance/noAwaitInLoops: 편집은 앞 편집의 결과에 차례로 한다

import { type BookTocEntry, flattenToc, nestToc } from "@epub/epub";
import { array, assert, constantFrom, nat, property, record } from "fast-check";
import { describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import {
  type Anchor,
  anchorOf,
  arrange,
  chaptersIn,
  endOfPart,
  isPart,
  type Outline,
  type OutlineItem,
  orderOf,
  type Part,
  type Place,
  partOf,
  placeChapter,
  placePart,
  withoutChapter,
} from "../convex/lib/outline.js";
import { getToc, saveToc, toFlatToc } from "../convex/lib/toc.js";
import { twoAuthors } from "./fixtures.js";

const link = (title: string, chapter: number, ...children: BookTocEntry[]): BookTocEntry => ({
  title,
  chapter,
  children,
});
const heading = (title: string, ...children: BookTocEntry[]): BookTocEntry => ({ title, children });

const body = (...headings: string[]) =>
  JSON.stringify({
    type: "doc",
    content: [
      ...headings.map((text) => ({
        ...{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] },
      })),
      { type: "paragraph", content: [{ type: "text", text: "글" }] },
    ],
  });

/** 제목이 `titles` 인 챕터가 있고, `toc` 를 주면 그 목차로 가져온 책. */
async function setUp(titles: readonly string[], toc?: readonly BookTocEntry[]) {
  const { t, author } = await twoAuthors();
  const { as } = author;
  const projectId = await as.mutation(api.projects.create, { title: "책", language: "ko" });
  for (const title of titles) {
    await as.mutation(api.chapters.create, { projectId, title });
  }
  if (toc !== undefined) {
    await t.run(async (ctx) => await saveToc(ctx, projectId, flattenToc(toc)));
  }

  const chapters = async () => await as.query(api.chapters.list, { projectId });
  const idOf = async (title: string) => {
    const found = (await chapters()).find((chapter) => chapter.title === title);
    if (found === undefined) {
      throw new Error(`없는 챕터: ${title}`);
    }
    return found._id;
  };
  /** 편집기가 보이는 것. */
  const outline = async (): Promise<Outline> =>
    arrange(
      (await chapters()).map(({ _id }) => _id),
      await as.query(api.parts.list, { projectId }),
    );
  /** 챕터는 제목, 부는 「제목[챕터들]」로 적은 목록. */
  const shown = async () => {
    const names = new Map((await chapters()).map(({ _id, title }) => [_id, title]));
    return (await outline())
      .map((item) => {
        const inside = chaptersIn(item)
          .map((id) => names.get(id))
          .join(" ");
        return isPart(item) ? `${item.title}[${inside}]` : inside;
      })
      .join(" ");
  };
  const partId = async (title: string) => {
    const part = (await outline()).filter(isPart).find((each) => each.title === title);
    if (part === undefined) {
      throw new Error(`없는 부: ${title}`);
    }
    return part.partId;
  };
  const stored = async () => await t.run(async (ctx) => await getToc(ctx, projectId));
  /** 내보내기가 받을 `Book.toc`. */
  const bookToc = async ({ includeDrafts = false } = {}) => {
    const all = (await chapters()).map(({ _id, title, isDraft }) => ({
      ...{ chapterId: _id, title, isDraft },
    }));
    return nestToc(toFlatToc((await stored())?.entries ?? [], all, { includeDrafts }));
  };
  const projectVersion = async () =>
    await t.run(async ({ db }) => (await db.query("projectRevisions").unique())?.projectVersion);

  const addPart = async (title: string, from?: string) =>
    await as.mutation(api.parts.create, {
      ...{ projectId, title },
      ...(from !== undefined && { from: await idOf(from) }),
    });
  const moveChapter = async (title: string, place: Place) =>
    await as.mutation(api.parts.moveChapter, { chapterId: await idOf(title), ...place });
  const movePart = async (title: string, after: Anchor | null) =>
    await as.mutation(api.parts.move, { projectId, partId: await partId(title), after });
  const removePart = async (title: string) =>
    await as.mutation(api.parts.remove, { projectId, partId: await partId(title) });
  return {
    ...{ t, as, author, projectId, chapters, idOf, outline, shown, partId, stored, bookToc },
    ...{ projectVersion, addPart, moveChapter, movePart, removePart },
  };
}

const five = ["1화", "2화", "3화", "4화", "5화"];

describe("부를 만들고 고치고 없앤다", () => {
  it("부가 없는 책은 목차를 두지 않고, 챕터를 옮겨도 그렇다", async () => {
    const { as, projectId, moveChapter, shown, stored } = await setUp(five);

    await moveChapter("1화", { partId: null, after: null });
    await moveChapter("5화", { partId: null, after: null });

    expect(await shown()).toBe("5화 1화 2화 3화 4화");
    expect(await as.query(api.parts.list, { projectId })).toEqual([]);
    expect(await stored()).toBeNull();
  });

  it("새 부는 책의 맨 끝에 비어 있고, 내보낸 목차에는 나오지 않는다", async () => {
    const { addPart, shown, bookToc } = await setUp(["1화", "2화"]);

    await addPart("1부");

    expect(await shown()).toBe("1화 2화 1부[]");
    expect(await bookToc()).toEqual([link("1화", 0), link("2화", 1)]);
  });

  it("챕터부터 새 부로 묶으면 부의 끝이나 다음 부 앞까지 들어간다", async () => {
    const { addPart, shown, bookToc } = await setUp(five);

    await addPart("1부", "2화");
    expect(await shown()).toBe("1화 1부[2화 3화 4화 5화]");
    await addPart("2부", "4화");
    expect(await shown()).toBe("1화 1부[2화 3화] 2부[4화 5화]");
    await addPart("머리", "1화");

    expect(await bookToc()).toEqual([
      heading("머리", link("1화", 0)),
      heading("1부", link("2화", 1), link("3화", 2)),
      heading("2부", link("4화", 3), link("5화", 4)),
    ]);
  });

  it("이름을 바꾸면 목차에도 바뀌고, 너무 길면 거절한다", async () => {
    const { as, projectId, addPart, shown, bookToc } = await setUp(["1화"]);
    const partId = await addPart("1부", "1화");

    await as.mutation(api.parts.rename, { projectId, partId, title: "1부 돌아온 계절" });

    expect(await shown()).toBe("1부 돌아온 계절[1화]");
    expect(await bookToc()).toEqual([heading("1부 돌아온 계절", link("1화", 0))]);
    await expect(
      as.mutation(api.parts.rename, { projectId, partId, title: "가".repeat(301) }),
    ).rejects.toMatchObject({ data: { code: "field-too-long" } });
  });

  it("부를 없애도 챕터는 그 자리에 남는다", async () => {
    const { addPart, removePart, shown, bookToc } = await setUp(five);
    await addPart("1부", "2화");
    await addPart("2부", "4화");

    await removePart("1부");
    expect(await shown()).toBe("1화 2화 3화 2부[4화 5화]");
    await removePart("2부");

    expect(await shown()).toBe("1화 2화 3화 4화 5화");
    expect(await bookToc()).toEqual(five.map((title, index) => link(title, index)));
  });

  it("없는 부, 없어진 자리로는 아무것도 바꾸지 않고 거절한다", async () => {
    const { as, projectId, idOf, addPart, stored, projectVersion } = await setUp(five);
    const partId = await addPart("1부", "4화");
    const before = [await stored(), await projectVersion()];
    const [first, last] = [await idOf("1화"), await idOf("5화")];

    for (const call of [
      as.mutation(api.parts.rename, { projectId, partId: "없는 부", title: "" }),
      as.mutation(api.parts.remove, { projectId, partId: "없는 부" }),
      as.mutation(api.parts.move, { projectId, partId: "없는 부", after: null }),
      as.mutation(api.parts.move, { projectId, partId, after: { partId } }),
      as.mutation(api.parts.move, { projectId, partId, after: { chapterId: last } }),
      as.mutation(api.parts.moveChapter, { chapterId: first, partId: "없는 부", after: null }),
      as.mutation(api.parts.moveChapter, {
        ...{ chapterId: first, partId: null, after: { chapterId: last } },
      }),
    ]) {
      await expect(call).rejects.toMatchObject({ data: { code: "not-found" } });
    }

    expect([await stored(), await projectVersion()]).toEqual(before);
  });

  it("다른 책의 챕터 뒤로 옮기거나 다른 책의 챕터부터 묶지 않는다", async () => {
    const { as, projectId, idOf, addPart } = await setUp(["1화"]);
    const partId = await addPart("1부");
    const other = await as.mutation(api.projects.create, { title: "다른 책", language: "ko" });
    const theirs = await as.mutation(api.chapters.create, { projectId: other, title: "1화" });
    const after = { chapterId: theirs };

    for (const call of [
      as.mutation(api.parts.create, { projectId, title: "2부", from: theirs }),
      as.mutation(api.parts.move, { projectId, partId, after }),
      as.mutation(api.parts.moveChapter, { chapterId: await idOf("1화"), partId: null, after }),
    ]) {
      await expect(call).rejects.toMatchObject({ data: { code: "not-found" } });
    }
  });

  it("바뀐 것이 있을 때만 projectVersion 이 1 오른다", async () => {
    const { as, projectId, addPart, moveChapter, movePart, removePart, idOf, projectVersion } =
      await setUp(five);
    const partId = await addPart("1부", "3화");
    const before = (await projectVersion())!;

    await moveChapter("3화", { partId, after: null });
    await movePart("1부", { chapterId: await idOf("2화") });
    expect(await projectVersion()).toBe(before);

    await moveChapter("3화", { partId, after: { chapterId: await idOf("4화") } });
    await movePart("1부", null);
    await as.mutation(api.parts.rename, { projectId, partId, title: "2부" });
    await removePart("2부");
    expect(await projectVersion()).toBe(before + 4);
  });

  it("챕터와 부를 더해 8 192줄을 넘으면 거절한다", async () => {
    const { t, as, projectId, idOf } = await setUp(["1화"]);
    const chapterId = await idOf("1화");
    await t.run(async ({ db }) => {
      await db.insert("tocs", {
        projectId,
        entries: Array.from({ length: 8192 }, () => ({ depth: 0, chapterId })),
      });
    });

    await expect(as.mutation(api.parts.create, { projectId, title: "1부" })).rejects.toMatchObject({
      data: { code: "toc-full" },
    });
  });

  it.each([null, "빈 부"])("목차가 가득 차도 새 챕터는 만든다(partId 가 %s)", async (partId) => {
    const { t, as, projectId, idOf } = await setUp(["1화"]);
    const chapterId = await idOf("1화");
    await t.run(async ({ db }) => {
      await db.insert("tocs", {
        projectId,
        entries: [
          { depth: 0, title: "1부", partId: "1부" },
          ...Array.from({ length: 8190 }, () => ({ depth: 1, chapterId })),
          { depth: 0, title: "빈 부", partId: "빈 부" },
        ],
      });
    });

    await as.mutation(api.chapters.create, { projectId, title: "2화", partId });
    const chapters = await as.query(api.chapters.list, { projectId });
    expect(chapters.map(({ title }) => title)).toEqual(["1화", "2화"]);
  });
});

describe("목차에 없는 챕터", () => {
  it("앞에 있던 부가 옮겨져도 따라가지 않는다", async () => {
    const { movePart, partId, shown } = await setUp(
      ["표지", "1화", "2화"],
      [heading("1부", link("1화", 1)), heading("2부", link("2화", 2))],
    );
    await movePart("1부", null);
    expect(await shown()).toBe("1부[1화] 표지 2부[2화]");
    await movePart("1부", { partId: await partId("2부") });
    expect(await shown()).toBe("표지 2부[2화] 1부[1화]");
  });

  it("앞 챕터를 지우거나 합쳐도 앞의 부에 들어가지 않는다", async () => {
    for (const edit of ["remove", "merge"] as const) {
      const { as, idOf, shown } = await setUp(
        ["1화", "부록", "판권"],
        [heading("1부", link("1화", 0)), link("부록", 1)],
      );
      const chapterId = await idOf("부록");
      await (edit === "remove"
        ? as.mutation(api.chapters.remove, { chapterId })
        : as.mutation(api.chapterOps.merge, { chapterId, into: await idOf("1화") }));
      expect(await shown()).toBe("1부[1화] 판권");
    }
  });

  it("새 부는 그 뒤, 책의 맨 끝에 생긴다", async () => {
    const { addPart, shown } = await setUp(["1화", "판권"], [link("1화", 0)]);
    await addPart("1부");
    expect(await shown()).toBe("1화 판권 1부[]");
  });
});

describe("챕터를 고치면 부가 따라간다", () => {
  it("빈 부 앞의 챕터를 나누면 바로 뒤에 온다", async () => {
    const { as, idOf, addPart, shown } = await setUp(["1화"]);
    await addPart("1부");
    await as.mutation(api.chapterOps.split, {
      ...{ chapterId: await idOf("1화"), baseVersion: 1, title: "1화 (2)" },
      ...{ head: body(), tail: body() },
    });
    expect(await shown()).toBe("1화 1화 (2) 1부[]");
  });

  const parted = async () => {
    const book = await setUp(five);
    const first = await book.addPart("1부", "2화");
    const second = await book.addPart("2부", "4화");
    return { ...book, first, second };
  };

  it("새 챕터는 준 부의 끝에, 부 밖이면 책의 맨 끝에 생긴다", async () => {
    const { as, projectId, first, addPart, shown } = await parted();
    const create = async (title: string, partId?: string | null) =>
      await as.mutation(api.chapters.create, {
        ...{ projectId, title },
        ...(partId !== undefined && { partId }),
      });

    await create("가", first);
    await create("나", await addPart("3부"));
    await create("다", null);
    expect(await shown()).toBe("1화 1부[2화 3화 가] 2부[4화 5화] 3부[나] 다");

    // 그 사이에 없어진 부.
    await create("라", "없는 부");
    expect(await shown()).toBe("1화 1부[2화 3화 가] 2부[4화 5화] 3부[나] 다 라");
  });

  it("부를 모르는 옛 편집기가 만든 챕터는 마지막 챕터의 부에 들어간다", async () => {
    const { as, projectId, shown } = await parted();

    await as.mutation(api.chapters.create, { projectId, title: "6화" });

    expect(await shown()).toBe("1화 1부[2화 3화] 2부[4화 5화 6화]");
  });

  it("옛 편집기가 옮기면 앞 챕터의 부에 들어가고, 원래 부의 맨 앞이면 그 부에 남는다", async () => {
    const { as, idOf, shown } = await parted();
    const move = async (title: string, after: string | null) =>
      await as.mutation(api.chapterOps.move, {
        ...{ chapterId: await idOf(title), after: after === null ? null : await idOf(after) },
      });

    await move("5화", "2화");
    expect(await shown()).toBe("1화 1부[2화 5화 3화] 2부[4화]");
    await move("3화", "1화");
    expect(await shown()).toBe("1화 1부[3화 2화 5화] 2부[4화]");
    await move("4화", null);
    expect(await shown()).toBe("4화 1화 1부[3화 2화 5화] 2부[]");
  });

  it("나눈 챕터는 같은 부에서 바로 뒤에 온다", async () => {
    const { as, idOf, shown } = await parted();
    const split = async (title: string, added: string) =>
      await as.mutation(api.chapterOps.split, {
        ...{ chapterId: await idOf(title), baseVersion: 1, title: added },
        ...{ head: body(), tail: body() },
      });

    await split("3화", "3화 (2)");
    await split("1화", "1화 (2)");

    expect(await shown()).toBe("1화 1화 (2) 1부[2화 3화 3화 (2)] 2부[4화 5화]");
  });

  it("합치면 앞 챕터의 부에 남고, 비게 된 부도 남는다", async () => {
    const { as, idOf, shown } = await parted();
    const merge = async (title: string, into: string) =>
      await as.mutation(api.chapterOps.merge, {
        ...{ chapterId: await idOf(title), into: await idOf(into) },
      });

    await merge("4화", "3화");
    await merge("5화", "3화");
    expect(await shown()).toBe("1화 1부[2화 3화] 2부[]");
    await merge("2화", "1화");
    expect(await shown()).toBe("1화 1부[3화] 2부[]");
  });

  it("지우면 부에서 빠지고, 챕터를 모두 지워도 부는 남는다", async () => {
    const { as, idOf, shown } = await parted();
    for (const title of five.toReversed()) {
      await as.mutation(api.chapters.remove, { chapterId: await idOf(title) });
    }
    expect(await shown()).toBe("1부[] 2부[]");
  });

  it("새 챕터로 복원하면 원래 챕터가 있는 부의 끝에 생긴다", async () => {
    const { t, as, idOf, shown } = await parted();
    for (const title of ["2화", "1화"]) {
      const chapterId = await idOf(title);
      const version = await t.run(
        async ({ db }) =>
          await db
            .query("chapterVersions")
            .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", chapterId))
            .first(),
      );
      await as.mutation(api.chapterOps.restoreAsNew, { versionId: version!._id });
    }

    expect(await shown()).toBe("1화 1부[2화 3화 2화] 2부[4화 5화] 1화");
  });

  it("초안을 빼면 초안만 든 부가 목차에 남지 않고, 넣으면 남는다", async () => {
    const { as, idOf, bookToc } = await parted();
    for (const title of ["4화", "5화"]) {
      await as.mutation(api.chapters.setDraft, { chapterId: await idOf(title), isDraft: true });
    }

    const first = [link("1화", 0), heading("1부", link("2화", 1), link("3화", 2))];
    expect(await bookToc()).toEqual(first);
    expect(await bookToc({ includeDrafts: true })).toEqual([
      ...first,
      heading("2부", link("4화", 3), link("5화", 4)),
    ]);
  });
});

describe("가져온 책의 목차", () => {
  const cases: [string, string[], BookTocEntry[], string][] = [
    [
      "더 깊은 묶음은 맨 위의 묶음만 부로 보인다",
      ["1화", "2화", "3화"],
      [
        heading(
          "1부",
          heading("상", link("1화", 0)),
          heading("하", link("2화", 1), link("3화", 2)),
        ),
      ],
      "1부[1화 2화 3화]",
    ],
    [
      "챕터를 가리키는 묶음은 부이고, 그 챕터는 부의 첫 챕터다",
      ["1부", "1화", "후기"],
      [link("1부", 0, link("1화", 1)), link("후기", 2)],
      "1부[1부 1화] 후기",
    ],
    [
      "한 챕터를 절마다 가리킨 항목은 챕터 하나다",
      ["1장", "2장"],
      [link("1장", 0, link("1.1", 0), link("1.2", 0)), link("2장", 1)],
      "1장 2장",
    ],
    [
      "여러 번 가리킨 챕터는 처음 나온 부에 있다",
      ["1화", "2화"],
      [heading("1부", link("1화", 0)), heading("2부", link("2화", 1), link("1화 다시", 0))],
      "1부[1화] 2부[2화]",
    ],
    [
      "목차에 없는 챕터는 바로 앞 챕터를 따른다",
      ["표지 뒤", "1화", "1화 둘째 쪽", "2화"],
      [heading("1부", link("1화", 1)), heading("2부", link("2화", 3))],
      "표지 뒤 1부[1화 1화 둘째 쪽] 2부[2화]",
    ],
    [
      "순서는 책을 읽는 순서이고, 흩어진 부는 가장 긴 구간만 부다",
      ["1화", "2화", "3화", "4화", "5화"],
      [
        heading("1부", link("1화", 0), link("3화", 2), link("4화", 3)),
        heading("2부", link("2화", 1), link("5화", 4)),
      ],
      "1화 2부[2화] 1부[3화 4화] 5화",
    ],
  ];

  it.each(cases)("%s. 고치지 않으면 목차가 그대로다", async (_, titles, toc, expected) => {
    const { shown, bookToc } = await setUp(titles, toc);

    expect(await shown()).toBe(expected);
    expect(await bookToc()).toEqual(toc);
  });

  it("부를 고쳐도 보이지 않는 깊은 묶음과 절은 남는다", async () => {
    const { as, projectId, partId, idOf, movePart, moveChapter, bookToc } = await setUp(
      ["1화", "2화", "3화", "4화"],
      [
        heading("1부", heading("상", link("1화", 0), link("2화", 1, link("2-1", 1)))),
        heading("2부", link("3화", 2), link("4화", 3)),
      ],
    );

    await as.mutation(api.parts.rename, {
      ...{ projectId, partId: await partId("1부"), title: "처음" },
    });
    await movePart("2부", null);
    await moveChapter("4화", {
      ...{ partId: await partId("처음"), after: { chapterId: await idOf("1화") } },
    });

    expect(await bookToc()).toEqual([
      heading("2부", link("3화", 0)),
      heading(
        "처음",
        heading("상", link("1화", 1), link("4화", 2), link("2화", 3, link("2-1", 3))),
      ),
    ]);
  });

  it("부를 없애면 아래의 묶음이 부가 되고, 부가 가리키던 챕터와 절은 챕터로 남는다", async () => {
    const { removePart, shown, bookToc } = await setUp(
      ["1부", "1화", "2화", "3화"],
      [
        link("1부", 0, link("차례", 0), link("1화", 1)),
        heading("2부", heading("상", link("2화", 2)), heading("하", link("3화", 3))),
      ],
    );

    await removePart("2부");
    expect(await shown()).toBe("1부[1부 1화] 상[2화] 하[3화]");
    await removePart("1부");

    expect(await shown()).toBe("1부 1화 상[2화] 하[3화]");
    expect(await bookToc()).toEqual([
      link("1부", 0, link("차례", 0)),
      link("1화", 1),
      heading("상", link("2화", 2)),
      heading("하", link("3화", 3)),
    ]);
  });

  it("부가 가리키던 챕터를 빼거나 그 앞에 다른 챕터를 넣으면 부는 묶는 제목이 된다", async () => {
    const toc = [link("1부", 0, link("1화", 1)), link("2화", 2)];
    const before = await setUp(["1부", "1화", "2화"], toc);
    await before.moveChapter("2화", { partId: await before.partId("1부"), after: null });
    expect(await before.bookToc()).toEqual([
      heading("1부", link("2화", 0), link("1부", 1), link("1화", 2)),
    ]);

    const out = await setUp(["1부", "1화", "2화"], toc);
    await out.moveChapter("1부", { partId: null, after: null });
    expect(await out.shown()).toBe("1부 1부[1화] 2화");
    expect(await out.bookToc()).toEqual([
      link("1부", 0),
      heading("1부", link("1화", 1)),
      link("2화", 2),
    ]);
  });

  it("부의 중간부터 새 부로 묶으면 걸친 묶음을 나눈다", async () => {
    const { addPart, shown, bookToc } = await setUp(
      ["1화", "2화", "3화", "4화"],
      [
        heading(
          "1부",
          heading("상", link("1화", 0), link("2화", 1), link("3화", 2)),
          heading("하", link("4화", 3)),
        ),
      ],
    );

    await addPart("2부", "2화");

    expect(await shown()).toBe("1부[1화] 2부[2화 3화 4화]");
    expect(await bookToc()).toEqual([
      heading("1부", heading("상", link("1화", 0))),
      heading("2부", link("2화", 1), link("3화", 2), heading("하", link("4화", 3))),
    ]);
  });

  it("목차에 없는 챕터는 부에 넣을 때만 목차에 들어간다", async () => {
    const { idOf, partId, moveChapter, bookToc } = await setUp(
      ["표지 뒤", "1화", "2화"],
      [heading("1부", link("1화", 1)), link("2화", 2)],
    );

    await moveChapter("표지 뒤", { partId: null, after: { chapterId: await idOf("2화") } });
    expect(await bookToc()).toEqual([heading("1부", link("1화", 0)), link("2화", 1)]);
    await moveChapter("표지 뒤", { partId: await partId("1부"), after: null });

    expect(await bookToc()).toEqual([
      heading("1부", link("표지 뒤", 0), link("1화", 1)),
      link("2화", 2),
    ]);
  });

  it("절마다 가리킨 챕터를 나눠도 부가 저절로 생기지 않는다", async () => {
    const { as, idOf, shown, bookToc } = await setUp(
      ["1장", "2장"],
      [
        link("1장", 0, link("1.1", 0), link("1.2", 0, link("1.2.1", 0)), link("1.3", 0)),
        link("2장", 1),
      ],
    );

    await as.mutation(api.chapterOps.split, {
      ...{ chapterId: await idOf("1장"), baseVersion: 1, title: "1.2" },
      ...{ head: body("1.1"), tail: body("1.2", "1.2.1", "1.3") },
    });

    expect(await shown()).toBe("1장 1.2 2장");
    expect(await bookToc()).toEqual([
      link("1장", 0, link("1.1", 0)),
      link("1.2", 1, link("1.2.1", 1)),
      link("1.3", 1),
      link("2장", 2),
    ]);
  });
});

it("챕터가 많은 부를 여러 번 옮겨도 순서가 맞는다", async () => {
  const { as, addPart, movePart, idOf, partId, shown, chapters } = await setUp(
    Array.from({ length: 30 }, (_, index) => `${index}`),
  );
  await addPart("가", "3");
  await addPart("나", "20");
  // 끼울 자리가 다 찬 책.
  for (let count = 0; count < 60; count += 1) {
    const [first, second] = (await chapters()).slice(0, 2);
    await as.mutation(api.parts.moveChapter, {
      ...{ chapterId: first!._id, partId: null, after: { chapterId: second!._id } },
    });
  }
  const before = await shown();

  await movePart("나", { chapterId: await idOf("0") });
  await movePart("가", { chapterId: await idOf("0") });
  await movePart("나", { chapterId: await idOf("2") });
  await movePart("가", { chapterId: await idOf("2") });
  await movePart("나", { partId: await partId("가") });

  expect(await shown()).toBe(before);
});

type Book = Awaited<ReturnType<typeof setUp>>;
interface Step {
  before: Outline;
  at: number;
  to: number;
}

const pick = <Item>(items: readonly Item[], at: number) => items[at % items.length];
const chapterAt = ({ before, at }: Step) => pick(orderOf(before), at);
const partAt = ({ before, at }: Step) => pick(before.filter(isPart), at);
const looseIn = (ids: readonly Id<"chapters">[]): Outline =>
  ids.map((chapterId) => ({ chapterId }));

async function moveTo({ as }: Book, step: Step, places: (others: Outline) => Place[]) {
  const chapterId = chapterAt(step);
  const place = chapterId && pick(places(withoutChapter(step.before, chapterId)), step.to);
  if (!(chapterId && place)) {
    return step.before;
  }
  await as.mutation(api.parts.moveChapter, { chapterId, ...place });
  return placeChapter(step.before, chapterId, place);
}

/** `chapterId` 부터 부의 끝이나 다음 부 앞까지를 `made` 로 묶은 짜임. */
function grouped(before: Outline, chapterId: Id<"chapters">, made: Omit<Part, "chapterIds">) {
  const index = before.findIndex((each) => chaptersIn(each).includes(chapterId));
  const item = before[index]!;
  if (isPart(item)) {
    const at = item.chapterIds.indexOf(chapterId);
    const [head, tail] = [item.chapterIds.slice(0, at), item.chapterIds.slice(at)];
    return before.toSpliced(index, 1, { ...item, chapterIds: head }, { ...made, chapterIds: tail });
  }
  const next = before.findIndex((other, at) => at > index && isPart(other));
  const end = next === -1 ? before.length : next;
  const chapterIds = orderOf(before.slice(index, end));
  return before.toSpliced(index, end - index, { ...made, chapterIds });
}

/** 저마다 서버를 부르고, 그 뒤에 보여야 할 짜임을 준다. */
const operations = {
  into: async (book: Book, step: Step) =>
    await moveTo(book, step, (others) =>
      others
        .filter(isPart)
        .flatMap((part) => [
          { partId: part.partId, after: null },
          ...part.chapterIds.map((chapterId) => ({ partId: part.partId, after: { chapterId } })),
        ]),
    ),
  out: async (book: Book, step: Step) =>
    await moveTo(book, step, (others) =>
      [null, ...others.map(anchorOf)].map((after) => ({ partId: null, after })),
    ),
  movePart: async ({ as, projectId }: Book, step: Step) => {
    const part = partAt(step);
    if (part === undefined) {
      return step.before;
    }
    const others = step.before.filter((item) => item !== part);
    const after = pick([null, ...others.map(anchorOf)], step.to) ?? null;
    await as.mutation(api.parts.move, { projectId, partId: part.partId, after });
    return placePart(step.before, part.partId, after);
  },
  addPart: async ({ as, projectId }: Book, { before }: Step) => {
    const partId = await as.mutation(api.parts.create, { projectId, title: "새 부" });
    return [...before, { partId, title: "새 부", chapterIds: [] }];
  },
  group: async ({ as, projectId }: Book, step: Step) => {
    const from = chapterAt(step);
    if (from === undefined) {
      return step.before;
    }
    const partId = await as.mutation(api.parts.create, { projectId, title: "묶음", from });
    return grouped(step.before, from, { partId, title: "묶음" });
  },
  removePart: async ({ as, projectId }: Book, step: Step) => {
    const part = partAt(step);
    if (part === undefined) {
      return step.before;
    }
    await as.mutation(api.parts.remove, { projectId, partId: part.partId });
    return step.before.flatMap((item) => (item === part ? looseIn(part.chapterIds) : item));
  },
  create: async ({ as, projectId }: Book, { before, to }: Step) => {
    const part = pick([undefined, ...before.filter(isPart)], to);
    const partId = part?.partId ?? null;
    const args = { projectId, title: "새 챕터", partId };
    const chapterId = await as.mutation(api.chapters.create, args);
    const added = [...before, { chapterId }];
    return part ? placeChapter(added, chapterId, endOfPart(part)) : added;
  },
  remove: async ({ as }: Book, step: Step) => {
    const chapterId = chapterAt(step);
    if (chapterId === undefined) {
      return step.before;
    }
    await as.mutation(api.chapters.remove, { chapterId });
    return withoutChapter(step.before, chapterId);
  },
  merge: async ({ as }: Book, { before, at }: Step) => {
    const order = orderOf(before);
    const index = order.length > 1 ? 1 + (at % (order.length - 1)) : 0;
    const [into, chapterId] = [order[index - 1], order[index]];
    if (into === undefined || chapterId === undefined) {
      return before;
    }
    await as.mutation(api.chapterOps.merge, { chapterId, into });
    return withoutChapter(before, chapterId);
  },
  split: async ({ as }: Book, step: Step) => {
    const from = chapterAt(step);
    if (from === undefined) {
      return step.before;
    }
    const { version: baseVersion } = await as.query(api.chapters.getBody, { chapterId: from });
    const result = await as.mutation(api.chapterOps.split, {
      ...{ chapterId: from, baseVersion, title: "뒤쪽", head: body(), tail: body() },
    });
    if (result.stale) {
      throw new Error("나누지 못했다");
    }
    const { chapterId } = result;
    return step.before.flatMap((item): Outline => {
      if (!chaptersIn(item).includes(from)) {
        return [item];
      }
      const ids = chaptersIn(item).flatMap((id) => (id === from ? [id, chapterId] : id));
      return isPart(item) ? [{ ...item, chapterIds: ids }] : looseIn(ids);
    });
  },
};

const edits = array(
  record({
    kind: constantFrom(
      ...(["into", "into", "into", "out", "out", "movePart", "movePart"] as const),
      ...([
        "addPart",
        "group",
        "group",
        "removePart",
        "create",
        "remove",
        "merge",
        "split",
      ] as const),
    ),
    ...{ at: nat(), to: nat() },
  }),
  { maxLength: 10 },
);

/** 읽는 순서대로 된 목차. 빠뜨린 챕터가 있다. */
const partialToc = array(constantFrom("부", "부 안", "부 밖", "없음"), {
  minLength: 1,
  maxLength: 7,
}).map((kinds) => {
  const toc: { title: string; depth: number; chapter?: number }[] = [];
  let depth = 0;
  for (const [chapter, kind] of kinds.entries()) {
    if (kind === "부") {
      toc.push({ title: `${chapter}부`, depth: 0 });
      depth = 1;
    } else if (kind === "부 밖") {
      depth = 0;
    }
    if (kind !== "없음") {
      toc.push({ title: `${chapter}화`, depth, chapter });
    }
  }
  return { titles: kinds.map((_, index) => `${index}화`), toc };
});

it("목차에 없는 챕터가 있어도 고치지 않은 챕터는 제자리에 보인다", async () => {
  await assert(
    property(partialToc, edits, async ({ titles, toc }, steps) => {
      const book = await setUp(titles, nestToc(toc));
      for (const { kind, at, to } of steps) {
        const before = await book.outline();
        const expected = await operations[kind](book, { before, at, to });
        expect(await book.outline()).toEqual(expected);
      }
    }),
    { numRuns: 300 },
  );
});

it("어떻게 고쳐도 화면이 셈한 짜임과 서버의 짜임, 내보낸 목차가 같다", async () => {
  await assert(
    property(nat(6), edits, async (count, steps) => {
      const book = await setUp(Array.from({ length: count + 1 }, (_, index) => `${index}화`));
      for (const { kind, at, to } of steps) {
        const before = await book.outline();
        const expected = await operations[kind](book, { before, at, to });
        expect(await book.outline()).toEqual(expected);
      }

      const order = (await book.chapters()).map(({ _id }) => _id);
      const numbersIn = (item: OutlineItem) => chaptersIn(item).map((id) => order.indexOf(id));
      const toc = (await book.bookToc()).map(({ title, chapter, children }) =>
        chapter === undefined ? [title, ...children.map((child) => child.chapter)] : chapter,
      );
      const expected = (await book.outline())
        .filter((item) => chaptersIn(item).length > 0)
        .map((item) => (isPart(item) ? [item.title, ...numbersIn(item)] : numbersIn(item)[0]));
      // 목차가 없으면 챕터 제목으로 만든다.
      expect(toc).toEqual((await book.stored()) === null ? [] : expected);
    }),
    { numRuns: 200 },
  );
});

/** 아무 모양의 목차. 순서가 어긋나고, 여러 번 가리키고, 빠뜨린 챕터가 있다. */
const anyToc = array(record({ up: nat(3), chapter: nat(8) }), { minLength: 1, maxLength: 12 }).map(
  (steps) => {
    let depth = -1;
    return steps.map(({ up, chapter }, index) => {
      depth = Math.max(Math.min(depth + 1, 3) - up, 0);
      return chapter > 5
        ? { title: `묶음 ${index}`, depth }
        : { title: `항목 ${index}`, depth, chapter };
    });
  },
);

it("어떤 목차로 가져와도 챕터가 한 번씩 읽는 순서로 보이고, 부를 고칠 수 있다", async () => {
  await assert(
    property(anyToc, nat(), nat(), async (toc, at, to) => {
      const { as, projectId, outline, chapters, bookToc } = await setUp(
        Array.from({ length: 6 }, (_, index) => `${index}화`),
        nestToc(toc),
      );
      const order = async () => (await chapters()).map(({ _id }) => _id);
      const before = await outline();
      expect(orderOf(before)).toEqual(await order());

      const chapterId = (await order())[at % 6]!;
      const places: Place[] = withoutChapter(before, chapterId).flatMap((item) => [
        { partId: null, after: anchorOf(item) },
        ...(isPart(item) ? [endOfPart(item)] : []),
      ]);
      const place = places[to % places.length]!;
      await as.mutation(api.parts.moveChapter, { chapterId, ...place });
      const moved = await outline();
      expect(orderOf(moved)).toEqual(await order());
      expect(orderOf(moved)).toEqual(orderOf(placeChapter(before, chapterId, place)!));
      // 흩어진 부에서는 가장 긴 구간이 바뀌어 부 밖에 보일 수 있다. 목차에는 그 부에 있다.
      const listed = partOf(await as.query(api.parts.list, { projectId }), chapterId);
      expect([listed?.partId, partOf(moved, chapterId)?.partId]).toContain(
        place.partId ?? undefined,
      );

      await as.mutation(api.parts.create, { projectId, title: "새로 묶음", from: chapterId });
      expect((await outline()).some((item) => isPart(item) && item.title === "새로 묶음")).toBe(
        true,
      );
      for (const { partId } of (await outline()).filter(isPart)) {
        await as.mutation(api.parts.remove, { projectId, partId });
      }
      expect(orderOf(await outline())).toEqual(await order());
      // 깊이가 뛰면 작업자가 목차를 겹칠 때 항목을 잃는다.
      const flat = flattenToc(await bookToc());
      expect(flat.every(({ depth }, index) => depth <= (flat[index - 1]?.depth ?? -1) + 1)).toBe(
        true,
      );
    }),
    { numRuns: 150 },
  );
});
