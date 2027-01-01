// @vitest-environment jsdom
/** 서버 없이 볼 수 있는 상태(docs/SCREENS.md §9.9). 원고와 이어지는 것은 `e2e/stats.spec.ts` 가 본다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookBodies as Page } from "@epub/backend/convex/bookText.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookSession, ChapterSession } from "../../contracts.js";
import { createBookBodies } from "../writing/bookBodies.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { WholeBook } from "./wholeBook.js";

const server = vi.hoisted(() => ({
  "chapters:list": [] as object[],
  "parts:list": [] as object[],
  "projects:get": {} as object,
}));
vi.mock("convex/react", () => ({
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useQueries: (queries: Record<string, { query: never }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query }]) => [
        key,
        server[getFunctionName(query) as keyof typeof server],
      ]),
    ),
}));
const { getFunctionName } = await import("convex/server");

const projectId = "book" as Id<"projects">;
const openBookInfo = vi.fn();
const closed = {
  ...{ projectId, current: null, statuses: new Map(), openBookInfo },
} as unknown as BookSession;
let setBook: (change: Partial<BookSession>) => void;
const write = (chapterId: string, text: string, { version = 1, docSchemaVersion = 1 } = {}) => ({
  ...{ chapterId: chapterId as Id<"chapters">, version, docSchemaVersion },
  doc: JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  }),
});

let root: Root;
const shown = () => document.body.textContent ?? "";
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent.startsWith(name));

async function show(read: () => Promise<Page>, change: Partial<BookSession> = {}): Promise<void> {
  const bodies = createBookBodies(read);
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => {
        const [book, set] = useState({ ...closed, ...change });
        setBook = (next) => set((now) => ({ ...now, ...next }));
        return (
          <section>
            <WholeBook bodies={bodies} book={book} />
          </section>
        );
      },
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await settle(() => root.render(<RouterProvider router={router as never} />));
  await pass(50);
}
const settle = async (step: () => unknown) =>
  await Promise.resolve(
    act(async () => {
      await step();
    }),
  );
const pass = async (ms: number) => await settle(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  server["projects:get"] = {};
  server["parts:list"] = [];
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => {
  await settle(() => root.unmount());
  vi.useRealTimers();
});

it("읽을 수 없는 챕터는 빼고 세고 몇 개인지 알린다. 빈 챕터로 치지 않는다", async () => {
  server["chapters:list"] = ["1화", "2화"].map((title, index) => ({ _id: `${index}`, title }));
  await show(() =>
    Promise.resolve({
      bodies: [write("0", "봄 밤"), write("1", "새 글", { docSchemaVersion: 999 })],
      ...{ next: 1, isDone: true },
    }),
  );
  expect(shown()).toContain("1개 챕터는 이 화면에서 읽을 수 없어 빼고 셌습니다.");
  expect([...document.querySelectorAll("dd")].map(({ textContent }) => textContent)).toEqual([
    ...["3", "2", "2", "0"],
  ]);
  expect(shown()).toContain("빈 챕터없음");
  expect(shown()).toContain("읽을 수 없음");
});

it("다 세기 전에는 진행만 보이고, 실패하면 알리고 다시 한다", async () => {
  server["chapters:list"] = [{ _id: "0", title: "1화" }];
  const read = vi
    .fn<() => Promise<Page>>()
    .mockImplementationOnce(
      async () =>
        await new Promise((_, reject) => {
          setTimeout(reject, 1000, new Error("끊김"));
        }),
    )
    .mockResolvedValue({ bodies: [write("0", "봄")], next: 1, isDone: true });
  await show(read);
  expect(document.querySelector("dl")).toBeNull();
  await pass(300);
  expect(shown()).toContain("챕터 0 / 1까지 세는 중");
  expect(document.querySelector("[role=progressbar]")).not.toBeNull();
  await pass(1000);
  expect(document.querySelector("[role=alert]")?.textContent).toContain(
    "책 전체의 글을 불러오지 못했습니다.",
  );
  await settle(() => button("다시 시도")?.click());
  await pass(50);
  expect(document.querySelector("dd")?.textContent).toBe("1");
});

it("표지가 없으면 책 정보를 여는 버튼이고, 있으면 글이다", async () => {
  server["chapters:list"] = [];
  const read = () => Promise.resolve({ bodies: [], next: 0, isDone: true });
  await show(read);
  await settle(() => button("표지")?.click());
  expect(openBookInfo).toHaveBeenCalledOnce();
  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  server["projects:get"] = { coverAssetId: "cover" };
  await show(read);
  expect(button("표지")).toBeUndefined();
  expect(shown()).toContain("표지있음");
});

it("고친 챕터를 떠나면 그 글이 저장되고 다시 올 때까지 앞의 수를 둔다", async () => {
  server["chapters:list"] = ["1화", "2화"].map((title, index) => ({ _id: `${index}`, title }));
  const chapterId = "0" as Id<"chapters">;
  const editor = createManuscriptEditor(
    { type: "doc", content: [{ type: "paragraph" }] },
    createImageUrls(() => Promise.resolve([])),
  );
  let latest = { bodies: [write("0", ""), write("1", "가을")], next: 1, isDone: true };
  const read = () =>
    new Promise<Page>((resolve) => {
      setTimeout(() => resolve(latest), 30);
    });
  await show(read, { current: { chapterId, editor } as unknown as ChapterSession });
  expect(shown()).toContain("빈 챕터1개");
  await settle(() => editor.commands.insertContent("봄밤"));
  const expectCounted = () => {
    expect(document.querySelector("dd")?.textContent).toBe("4");
    expect(shown()).toContain("빈 챕터없음");
  };
  expectCounted();

  await settle(() =>
    setBook({ current: null, statuses: new Map([[chapterId, { kind: "saving" }]]) }),
  );
  expectCounted();
  await pass(1000);
  expectCounted();
  latest = { bodies: [write("0", "봄밤", { version: 2 })], next: 2, isDone: true };
  await settle(() =>
    setBook({ statuses: new Map([[chapterId, { kind: "saved", savedAt: null }]]) }),
  );
  expectCounted();
  await pass(1000);
  expectCounted();
  editor.destroy();
});

it("센 뒤에 새로 읽지 못하면 앞의 수를 두고 알린다", async () => {
  server["chapters:list"] = [{ _id: "0", title: "1화" }];
  const read = vi
    .fn<() => Promise<Page>>()
    .mockResolvedValueOnce({ bodies: [write("0", "봄")], next: 1, isDone: true })
    .mockRejectedValueOnce(new Error("끊김"))
    .mockResolvedValue({ bodies: [write("0", "봄밤", { version: 2 })], next: 2, isDone: true });
  await show(read);
  await settle(() => setBook({ statuses: new Map([["0" as Id<"chapters">, { kind: "stale" }]]) }));
  await pass(50);
  expect(document.querySelector("[role=alert]")).not.toBeNull();
  expect(document.querySelector("dd")?.textContent).toBe("1");
  await settle(() => button("다시 시도")?.click());
  await pass(50);
  expect(document.querySelector("[role=alert]")).toBeNull();
  expect(document.querySelector("dd")?.textContent).toBe("2");
});

it("「더 보기」를 누르면 새로 나온 첫 줄로 초점이 간다", async () => {
  const chapters = Array.from({ length: 25 }, (_, index) => `${index}`);
  server["chapters:list"] = chapters.map((id) => ({ _id: id, title: `${id}번` }));
  await show(() =>
    Promise.resolve({ bodies: chapters.map((id) => write(id, "글")), next: 1, isDone: true }),
  );
  await settle(() => button("더 보기 · 5개 남음")?.click());
  expect(document.activeElement?.textContent).toBe("20번1자");
});

it("부마다 하나씩 있는 같은 제목은 알리지 않는다", async () => {
  server["chapters:list"] = ["0", "1"].map((id) => ({ _id: id, title: "1장" }));
  const read = () =>
    Promise.resolve({ bodies: [write("0", "글"), write("1", "글")], next: 1, isDone: true });
  server["parts:list"] = [
    { partId: "a", title: "1부", chapterIds: ["0"] },
    { partId: "b", title: "2부", chapterIds: ["1"] },
  ];
  await show(read);
  expect(shown()).toContain("같은 제목의 챕터없음");
});
