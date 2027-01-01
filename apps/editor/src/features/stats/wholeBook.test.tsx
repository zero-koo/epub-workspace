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
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookSession } from "../../contracts.js";
import { createBookBodies } from "../writing/bookBodies.js";
import { WholeBook } from "./wholeBook.js";

const server = vi.hoisted(() => ({ chapters: [] as object[], project: {} as object }));
vi.mock("convex/react", () => ({
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useQueries: (queries: Record<string, { query: never }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query }]) => [
        key,
        getFunctionName(query) === "chapters:list" ? server.chapters : server.project,
      ]),
    ),
}));
const { getFunctionName } = await import("convex/server");

const projectId = "book" as Id<"projects">;
const openBookInfo = vi.fn();
const book = {
  ...{ projectId, current: null, statuses: new Map(), openBookInfo },
} as unknown as BookSession;
const write = (chapterId: string, text: string, docSchemaVersion = 1) => ({
  ...{ chapterId: chapterId as Id<"chapters">, version: 1, docSchemaVersion },
  doc: JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  }),
});

let root: Root;
const shown = () => document.body.textContent ?? "";
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent.startsWith(name));

async function show(read: () => Promise<Page>): Promise<void> {
  const bodies = createBookBodies(read);
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <WholeBook bodies={bodies} book={book} /> }),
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
  server.project = {};
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => {
  await settle(() => root.unmount());
  vi.useRealTimers();
});

it("읽을 수 없는 챕터는 빼고 세고 몇 개인지 알린다. 빈 챕터로 치지 않는다", async () => {
  server.chapters = ["1화", "2화"].map((title, index) => ({ _id: `${index}`, title }));
  await show(() =>
    Promise.resolve({
      bodies: [write("0", "봄 밤"), write("1", "새 글", 999)],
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
  server.chapters = [{ _id: "0", title: "1화" }];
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
  server.chapters = [];
  const read = () => Promise.resolve({ bodies: [], next: 0, isDone: true });
  await show(read);
  await settle(() => button("표지")?.click());
  expect(openBookInfo).toHaveBeenCalledOnce();
  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  server.project = { coverAssetId: "cover" };
  await show(read);
  expect(button("표지")).toBeUndefined();
  expect(shown()).toContain("표지있음");
});
