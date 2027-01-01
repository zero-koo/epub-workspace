// @vitest-environment jsdom

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { books, close, FakeConvex, settle, show } from "../library/fakeConvex.js";
import { useBookColor } from "./index.js";
import { looksOf } from "./palette.js";
import { colorOfUrl } from "./readCover.js";

vi.mock("./readCover.js", () => ({ colorOfUrl: vi.fn(), colorOfImage: vi.fn() }));

const [BOOK] = books(1) as [Doc<"projects">];
const COVER = "a1" as Id<"assets">;
const auto = looksOf(BOOK._id).color;

function Book() {
  useBookColor(useLiveQuery(api.projects.get, { projectId: BOOK._id }).value);
  return null;
}

let convex: FakeConvex;
let reading: PromiseWithResolvers<Awaited<ReturnType<typeof colorOfUrl>>>;
const colorCover = vi.fn();
const painted = () => document.documentElement.dataset.bookColor;

beforeEach(async () => {
  reading = Promise.withResolvers();
  vi.mocked(colorOfUrl)
    .mockReset()
    .mockImplementation(async (getUrl) => {
      await getUrl();
      return await reading.promise;
    });
  convex = new FakeConvex();
  convex.on.set("assets:getUrls", () => ["/cover"]);
  convex.on.set("projects:colorCover", colorCover.mockReset());
  await show(Book, convex);
});
afterEach(close);

it("책을 받기 전에는 어떤 색도 보이지 않고, 표지가 없으면 id 의 색이다", async () => {
  expect(painted()).toBe("unknown");
  await convex.reply({ data: BOOK });
  expect(painted()).toBe(auto);
});

it("적힌 색이 있으면 표지를 읽지 않는다", async () => {
  await convex.reply({ data: { ...BOOK, coverAssetId: COVER, coverColor: "teal" } });
  expect(painted()).toBe("teal");
  expect(colorOfUrl).not.toHaveBeenCalled();
});

it("색이 없는 표지는 한 번 읽어 적고, 그동안 다른 색을 보이지 않는다", async () => {
  await convex.reply({ data: { ...BOOK, coverAssetId: COVER } });
  expect(painted()).toBe("unknown");
  await settle(() => reading.resolve("plum"));
  expect(colorCover.mock.calls).toEqual([
    [{ projectId: BOOK._id, coverAssetId: COVER, coverColor: "plum" }],
  ]);
  expect(painted()).toBe("plum");
  await convex.reply({ data: { ...BOOK, coverAssetId: COVER, coverColor: "plum" } });
  expect(painted()).toBe("plum");
  expect(colorOfUrl).toHaveBeenCalledTimes(1);
});

it.each([
  ["거절돼도", async () => await Promise.reject(new Error("비밀"))],
  ["답이 오지 않아도", async () => await new Promise<never>(() => undefined)],
])("색을 적는 것이 %s 읽은 색을 쓴다", async (_, store) => {
  convex.on.set("projects:colorCover", store);
  await convex.reply({ data: { ...BOOK, coverAssetId: COVER } });
  await settle(() => reading.resolve("plum"));
  expect(painted()).toBe("plum");
});

it("읽을 수 없는 표지면 id 의 색이고 적지 않는다", async () => {
  await convex.reply({ data: { ...BOOK, coverAssetId: COVER } });
  await settle(() => reading.resolve(null));
  expect(painted()).toBe(auto);
  expect(colorCover).not.toHaveBeenCalled();
});

it("책을 떠나면 무채색으로 돌아간다", async () => {
  await convex.reply({ data: BOOK });
  await close();
  expect(painted()).toBeUndefined();
  await show(Book, convex);
});
