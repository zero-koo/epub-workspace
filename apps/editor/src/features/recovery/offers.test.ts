import { beforeEach, expect, it, vi } from "vitest";
import { BOOK, CHAPTER, draftOf, FakeServer, fakeTabs, paragraph, USER } from "./fakes.js";
import { MemoryStore } from "./memoryStore.js";
import { findOffers } from "./offers.js";

let store: MemoryStore;
let server: FakeServer;

beforeEach(() => {
  store = new MemoryStore();
  server = new FakeServer();
});

const find = async (...live: string[]) =>
  await findOffers({ store, server, tabs: fakeTabs(...live) }, USER, () => true);
const situations = async () => (await find()).offers.map(({ situation }) => situation);

it("서버가 그대로면 unchanged, 앞섰으면 ahead 다", async () => {
  await store.put(draftOf("내 글"));
  expect(await situations()).toEqual(["unchanged"]);
  server.chapters.get(CHAPTER)!.version = 5;
  expect(await situations()).toEqual(["ahead"]);
});

it("서버의 번호가 뒤로 갔으면 ahead 처럼 묻고 번호만 로그에 남긴다", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await store.put(draftOf("내 글", { baseVersion: 4 }));
  expect(await situations()).toEqual(["ahead"]);
  expect(warn.mock.calls).toEqual([
    [JSON.stringify({ event: "editor.version_regressed", local: 4, server: 1 })],
  ]);
  warn.mockRestore();
});

it("서버가 같은 글을 받았으면 묻지 않고 지운다", async () => {
  await store.put(draftOf("서버의 글", { baseVersion: 0 }));
  expect(await situations()).toEqual([]);
  expect(store.drafts.size).toBe(0);
});

it("글이 같아도 제목이 가지 못했으면 묻는다", async () => {
  await store.put(draftOf("서버의 글", { title: "고친 제목", isTitleUnsaved: true }));
  expect(await situations()).toEqual(["unchanged"]);
  server.chapters.get(CHAPTER)!.title = "고친 제목";
  expect(await situations()).toEqual([]);
});

it("챕터가 없는 것과 책이 없는 것을 나눈다", async () => {
  await store.put(draftOf("내 글"));
  server.chapters.delete(CHAPTER);
  expect(await situations()).toEqual(["no-chapter"]);
  server.books.delete(BOOK);
  expect(await situations()).toEqual(["no-book"]);
});

it("살아 있는 탭의 글은 묻지 않고 그 탭을 알려 준다", async () => {
  await store.put(draftOf("다른 탭의 글", { tabId: "other" }));
  expect(await find("other")).toEqual({ offers: [], liveTabs: ["other"] });
  expect((await find()).offers).toHaveLength(1);
});

it("이 탭의 글은 저장할 챕터가 없어졌을 때만 묻는다", async () => {
  await store.put(draftOf("서버의 글", { tabId: "mine" }));
  expect(await situations()).toEqual([]);
  expect(store.drafts.size).toBe(1);
  server.chapters.delete(CHAPTER);
  expect(await situations()).toEqual(["no-chapter"]);
});

it("최근 것부터 주고, 하나를 못 읽어도 나머지를 준다", async () => {
  await store.put(draftOf("옛 글", { tabId: "a", writtenAt: 1 }));
  await store.put(draftOf("새 버전의 글", { tabId: "b", writtenAt: 2, docSchemaVersion: 999 }));
  await store.put(draftOf("새 글", { tabId: "c", writtenAt: 3 }));
  const { offers } = await find();
  expect(offers.map(({ draft }) => draft.tabId)).toEqual(["c", "a"]);
  // 새 버전의 편집기가 읽을 수 있게 남겨 둔다.
  expect(store.drafts.size).toBe(3);
});

it("서버가 받지 않는 글도 묻는다", async () => {
  const tooLong = JSON.stringify(paragraph("가".repeat(250_001)));
  await store.put(draftOf("", { doc: tooLong }));
  expect(await situations()).toEqual(["unchanged"]);
});
