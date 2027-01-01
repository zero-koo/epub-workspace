// @vitest-environment jsdom
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { books, close, FakeConvex, settle, show } from "./fakeConvex.js";
import { Library } from "./index.js";

vi.mock("../account/index.js", () => ({ AccountMenu: () => null }));
vi.mock("../recovery/index.js", () => ({ UnsavedNotice: () => null }));

const MINUTE = 60 * 1000;

let convex: FakeConvex;
/** 서버에 물은 것마다 하나. 테스트가 답을 준다. */
let asked: { ids: string[]; answer: PromiseWithResolvers<string[]> }[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  asked = [];
  convex = new FakeConvex();
  convex.on.set("assets:getUrls", ({ assetIds }: { assetIds: string[] }) => {
    const answer = Promise.withResolvers<string[]>();
    asked.push({ ids: assetIds, answer });
    return answer.promise;
  });
  await show(Library, convex);
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
});

const withCovers = (count: number): Doc<"projects">[] =>
  books(count).map((book, index) => ({ ...book, coverAssetId: `a${index}` as Id<"assets"> }));
const answer = async (turn: number, ...urls: string[]) =>
  await settle(() => asked[turn]!.answer.resolve(urls));
const refuse = async (turn: number) =>
  await settle(() => asked[turn]!.answer.reject(new Error("비밀")));
const comeBack = async (after: number) =>
  await settle(() => {
    vi.setSystemTime(Date.now() + after);
    globalThis.dispatchEvent(new Event("focus"));
  });
const images = () => [...document.querySelectorAll("main img")];
const shown = () => images().map((image) => image.getAttribute("src"));
/** 도형 표지의 수. */
const drawn = () => document.querySelectorAll("main [data-book-color]").length;
const breakImage = async () => await settle(() => images()[0]!.dispatchEvent(new Event("error")));

it("표지를 한 번에 물어 그린다", async () => {
  await convex.reply({ data: [...withCovers(2), ...books(3).slice(2)] });
  expect(asked.map(({ ids }) => ids)).toEqual([["a0", "a1"]]);
  await answer(0, "/0", "/1");
  expect(shown()).toEqual(["/0", "/1"]);
});

it("받는 동안에는 빈 칸으로 기다리고, 받지 못하면 도형 표지로 대신한다", async () => {
  await convex.reply({ data: [...withCovers(1), ...books(2).slice(1)] });
  // 표지가 없는 책만 도형 표지다.
  expect(drawn()).toBe(1);
  await refuse(0);
  expect(drawn()).toBe(2);
});

it("통째로 거절돼도 책은 보이고, 목록이 바뀌면 새 목록으로 다시 묻는다", async () => {
  await convex.reply({ data: withCovers(2) });
  await refuse(0);
  expect(document.querySelectorAll("main li")).toHaveLength(2);
  expect(shown()).toEqual([]);

  await convex.reply({ data: withCovers(1) });
  expect(asked[1]?.ids).toEqual(["a0"]);
  await answer(1, "/0");
  expect(shown()).toEqual(["/0"]);
});

it("늦게 온 앞의 답은 버린다", async () => {
  await convex.reply({ data: withCovers(1) });
  await convex.reply({ data: withCovers(2) });
  await answer(1, "/new0", "/new1");
  await answer(0, "/old0");
  expect(shown()).toEqual(["/new0", "/new1"]);
});

it("10분이 지난 뒤 창에 돌아올 때만 새로 묻는다", async () => {
  await convex.reply({ data: withCovers(1) });
  await answer(0, "/0");
  await comeBack(9 * MINUTE);
  expect(asked).toHaveLength(1);
  await comeBack(2 * MINUTE);
  expect(asked).toHaveLength(2);
  // 답을 기다리는 동안에는 겹쳐 묻지 않는다.
  await comeBack(0);
  expect(asked).toHaveLength(2);
  await answer(1, "/1");
  expect(shown()).toEqual(["/1"]);
});

it("받지 못했으면 10분을 기다리지 않고 창에 돌아올 때 다시 묻는다", async () => {
  await convex.reply({ data: withCovers(1) });
  await refuse(0);
  await comeBack(0);
  await answer(1, "/0");
  expect(shown()).toEqual(["/0"]);
});

it("그림이 열리지 않으면 한 번만 새로 묻고, 그래도 안 되면 도형 표지로 대신한다", async () => {
  await convex.reply({ data: withCovers(1) });
  await answer(0, "/0");
  await breakImage();
  expect(asked).toHaveLength(2);
  expect(drawn()).toBe(0);
  await answer(1, "/1");
  expect(shown()).toEqual(["/1"]);
  await breakImage();
  expect(asked).toHaveLength(2);
  expect(shown()).toEqual([]);
  expect(drawn()).toBe(1);
  await comeBack(MINUTE);
  expect(asked).toHaveLength(2);
});
