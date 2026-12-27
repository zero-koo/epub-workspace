import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api.js";
import schema from "../convex/schema.js";
import { twoAuthors } from "./fixtures.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const secret = "비밀 원고";

const lines: string[] = [];
beforeEach(() => {
  lines.length = 0;
  for (const level of ["debug", "error", "info", "log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...given: unknown[]) => {
      lines.push(`${level} ${given.map(String).join(" ")}`);
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

const delayed = { event: "editor.saves_delayed", chapters: 3, oldestMs: 45_000 } as const;
const offered = { event: "editor.restore_offered", serverAhead: true } as const;

describe("editorEvents.record", () => {
  it.each([delayed, offered])("$event 를 작가의 id 와 함께 한 줄로 남긴다", async (given) => {
    const { author } = await twoAuthors();

    expect(await author.as.mutation(api.editorEvents.record, given)).toBeNull();

    expect(lines).toHaveLength(1);
    const [level, line] = [lines[0]!.slice(0, 4), lines[0]!.slice(5)];
    expect(level).toBe("info");
    expect(JSON.parse(line)).toEqual({ ...given, userId: author.id });
  });

  it("데이터베이스에 쓰지 않는다", async () => {
    const { t, author } = await twoAuthors();
    const everything = async () =>
      await t.run(
        async ({ db }) =>
          await Promise.all([
            db.system.query("_scheduled_functions").take(100),
            ...(Object.keys(schema.tables) as (keyof typeof schema.tables)[]).map(
              async (table) => await db.query(table).take(100),
            ),
          ]),
      );
    const before = await everything();

    await author.as.mutation(api.editorEvents.record, delayed);
    await author.as.mutation(api.editorEvents.record, offered);

    expect(await everything()).toEqual(before);
  });

  it.each([
    [
      { chapters: 8192, oldestMs: DAY_MS },
      { chapters: 8192, oldestMs: DAY_MS },
    ],
    [
      { chapters: 8193, oldestMs: DAY_MS + 1 },
      { chapters: 8192, oldestMs: DAY_MS },
    ],
    [
      { chapters: -1, oldestMs: -0.4 },
      { chapters: 0, oldestMs: 0 },
    ],
    [
      { chapters: 1, oldestMs: 30_000.6 },
      { chapters: 1, oldestMs: 30_001 },
    ],
    [
      { chapters: Number.POSITIVE_INFINITY, oldestMs: Number.NaN },
      { chapters: 8192, oldestMs: 0 },
    ],
  ])("숫자를 상한으로 자른다: %o", async (given, kept) => {
    const { author } = await twoAuthors();

    await author.as.mutation(api.editorEvents.record, { ...delayed, ...given });

    expect(lines.map((line) => JSON.parse(line.slice(5)))).toMatchObject([kept]);
  });

  it.each([
    { ...delayed, title: secret },
    { ...delayed, chapters: secret },
    { ...offered, serverAhead: secret },
    { ...delayed, serverAhead: true },
    { ...offered, event: secret },
    { event: "chapter.save_stale", projectId: secret },
    { event: "editor.saves_delayed", chapters: 3 },
  ])("정하지 않은 필드나 글자는 거절하고 로그에 남기지 않는다: %o", async (given) => {
    const { author } = await twoAuthors();

    await expect(
      author.as.mutation(api.editorEvents.record, given as typeof delayed),
    ).rejects.toMatchObject({ data: { code: "invalid-arguments" } });

    expect(lines).toEqual([]);
  });
});
