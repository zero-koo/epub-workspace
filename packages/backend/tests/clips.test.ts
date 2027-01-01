import { CHAPTER_SCHEMA_VERSION } from "@epub/chapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";

const CLIP_LIMIT = 100;
const MAX_BYTES = 32 * 1024;

const docOf = (...content: object[]) => JSON.stringify({ type: "doc", content });
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const hello = docOf(paragraph("안녕하세요."));

/** 저장하면 꼭 `bytes` 바이트가 되는 글. */
const docOfSize = (bytes: number) =>
  docOf(paragraph("a".repeat(bytes - docOf(paragraph("")).length)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setUp() {
  const world = await twoAuthors();
  const fill = async (ownerId: Id<"users">, count: number) =>
    await world.t.run(async ({ db }) => {
      await Promise.all(
        Array.from({ length: count }, (_, index) =>
          db.insert("clips", { ownerId, name: `${index}`, doc: hello, docSchemaVersion: 1 }),
        ),
      );
    });
  return { ...world, fill };
}

describe("상용구", () => {
  it("저장한 것을 최근 것부터 그 작가에게만 준다", async () => {
    const { author, stranger } = await setUp();
    await author.as.mutation(api.clips.create, { name: "작가의 말", doc: hello });
    await author.as.mutation(api.clips.create, { name: "판권", doc: hello });

    expect(await author.as.query(api.clips.list)).toMatchObject([
      { name: "판권", doc: hello, docSchemaVersion: CHAPTER_SCHEMA_VERSION },
      { name: "작가의 말" },
    ]);
    expect(await stranger.as.query(api.clips.list)).toEqual([]);
  });

  it("넘긴 것만 고치고, 지우면 없어진다", async () => {
    const { author } = await setUp();
    const clipId = await author.as.mutation(api.clips.create, { name: "인사", doc: hello });
    const changed = docOf(paragraph("반갑습니다."));

    await author.as.mutation(api.clips.save, { clipId, name: "첫인사" });
    expect(await author.as.query(api.clips.list)).toMatchObject([{ name: "첫인사", doc: hello }]);
    await author.as.mutation(api.clips.save, { clipId, doc: changed });
    expect(await author.as.query(api.clips.list)).toMatchObject([{ name: "첫인사", doc: changed }]);
    await author.as.mutation(api.clips.remove, { clipId });
    expect(await author.as.query(api.clips.list)).toEqual([]);
  });

  it("옛 버전으로 적힌 글을 고치면 버전도 함께 오른다", async () => {
    const { author, fill } = await setUp();
    await fill(author.id, 1);
    const [clip] = await author.as.query(api.clips.list);

    await author.as.mutation(api.clips.save, { clipId: clip!._id, doc: hello });

    expect(await author.as.query(api.clips.list)).toMatchObject([
      { docSchemaVersion: CHAPTER_SCHEMA_VERSION },
    ]);
  });

  it("백 개까지 만들고, 다른 작가의 것은 세지 않는다", async () => {
    const { author, stranger, fill } = await setUp();
    const create = async (who: typeof author) =>
      await who.as.mutation(api.clips.create, { name: "하나 더", doc: hello });
    await fill(author.id, CLIP_LIMIT - 1);

    await create(author);
    await expect(create(author)).rejects.toMatchObject({ data: { code: "clip-limit-reached" } });
    await create(stranger);
  });

  it("글의 크기와 이름의 길이를 만들 때와 고칠 때 모두 본다", async () => {
    const { author } = await setUp();
    const clipId = await author.as.mutation(api.clips.create, {
      ...{ name: "가".repeat(50), doc: docOfSize(MAX_BYTES) },
    });
    const tooLong = { doc: docOfSize(MAX_BYTES + 1) };
    const longName = { name: "가".repeat(51) };
    const clipTooLong = { data: { code: "clip-too-long" } };
    const nameTooLong = { data: { code: "field-too-long", field: "clip.name", max: 50 } };

    await expect(
      author.as.mutation(api.clips.create, { name: "긴 글", ...tooLong }),
    ).rejects.toMatchObject(clipTooLong);
    await expect(author.as.mutation(api.clips.save, { clipId, ...tooLong })).rejects.toMatchObject(
      clipTooLong,
    );
    await expect(
      author.as.mutation(api.clips.create, { doc: hello, ...longName }),
    ).rejects.toMatchObject(nameTooLong);
    await expect(author.as.mutation(api.clips.save, { clipId, ...longName })).rejects.toMatchObject(
      nameTooLong,
    );
  });

  it.each([
    ["clip-has-image", docOf({ type: "image", attrs: { src: "a", alt: "" } })],
    [
      "footnote-not-found",
      docOf({
        ...paragraph(""),
        content: [{ type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "a" } }] }],
      }),
    ],
    ["unknown-node", docOf({ type: "table" })],
  ])("받지 않는 글이면 %s 이고 아무것도 남지 않는다", async (code, doc) => {
    const { author } = await setUp();
    await expect(
      author.as.mutation(api.clips.create, { name: "안 됨", doc }),
    ).rejects.toMatchObject({ data: { code } });
    expect(await author.as.query(api.clips.list)).toEqual([]);
  });

  it("계정을 지우는 길은 그 작가의 상용구만 모두 지운다", async () => {
    const { t, author, stranger, fill } = await setUp();
    const log = vi.spyOn(console, "info");
    await fill(author.id, CLIP_LIMIT);
    await fill(stranger.id, 1);

    await t.mutation(internal.cleanup.clips.purgeOwner, { ownerId: author.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await author.as.query(api.clips.list)).toEqual([]);
    expect(await stranger.as.query(api.clips.list)).toHaveLength(1);
    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(new Set(lines.map(({ task }) => task))).toEqual(new Set(["clips"]));
    expect(lines.reduce((sum, { count }) => sum + count, 0)).toBe(CLIP_LIMIT);
  });
});
