// @vitest-environment jsdom
/** 원고 세션(epub-workspace#53)과 이어지는 것과, 서버 없이 볼 수 있는 상태. 나머지는 `e2e/chapters.spec.ts` 가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookSession, ChapterSession, SaveStatus } from "../../contracts.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { codeMessage } from "../../lib/messages.js";
import { type Chapter, titleAsObject } from "./actions.js";
import { ChapterList } from "./index.js";

const server = vi.hoisted(() => ({
  list: undefined as unknown,
  create: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQueries: (queries: object) =>
    Object.fromEntries(Object.keys(queries).map((key) => [key, server.list])),
  useMutation: (mutation: FunctionReference<"mutation">) => {
    const { create, remove } = server;
    const send = { "chapters:create": create, "chapters:remove": remove }[
      getFunctionName(mutation)
    ];
    return Object.assign((args: unknown) => send?.(args), { withOptimisticUpdate: () => vi.fn() });
  },
}));

const projectId = "book" as Id<"projects">;
const idOf = (title: string) => title as Id<"chapters">;
const chapter = (title: string): Chapter => ({
  _id: idOf(title),
  _creationTime: 0,
  projectId,
  title,
  isDraft: false,
  position: 0,
});

let root: Root;
const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));

beforeEach(() => {
  server.create.mockReset();
  server.remove.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  // jsdom 은 배치를 하지 않는다. 미는 상자의 높이가 있어야 줄을 그린다.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  HTMLElement.prototype.scrollTo = vi.fn();
  document.body.innerHTML = "<div style='overflow-y: auto'></div>";
  root = createRoot(document.querySelector("div")!);
});

afterEach(async () => {
  await settle(() => root.unmount());
  vi.restoreAllMocks();
});

async function open(
  list: Chapter[],
  book: Partial<BookSession> = {},
  chapterId: Id<"chapters"> | null = idOf("1화"),
) {
  server.list = list;
  const session: BookSession = {
    projectId,
    current: null,
    statuses: new Map(),
    flushAll: vi.fn(),
    openHistory: vi.fn(),
    openBookInfo: vi.fn(),
    openExport: vi.fn(),
    setLocalBackup: vi.fn(),
    ...book,
  };
  const router = createRouter({
    routeTree: createRootRoute({
      component: function Page() {
        return (
          <ChapterList
            book={session}
            chapterId={chapterId}
            listing={useLiveQuery(api.chapters.list, { projectId })}
          />
        );
      },
    }),
    history: createMemoryHistory(),
  });
  await settle(() => root.render(<RouterProvider router={router as never} />));
  return router;
}

const textOf = (index: number) => document.querySelectorAll("li a")[index]?.textContent;

it.each<[SaveStatus, string]>([
  [{ kind: "retrying" }, "2화저장 안 됨"],
  [{ kind: "stale" }, "2화저장 안 됨"],
  [{ kind: "rejected", code: "too-deep" }, "2화저장 안 됨"],
  [{ kind: "offline" }, "2화저장 안 됨"],
  [{ kind: "saving" }, "2화"],
  [{ kind: "saved", savedAt: 0 }, "2화"],
])("저장 상태가 %j 인 줄은 「%s」다", async (status, expected) => {
  await open([chapter("1화"), chapter("2화")], { statuses: new Map([[idOf("2화"), status]]) });
  expect([textOf(0), textOf(1)]).toEqual(["1화", expected]);
});

async function choose(index: number, name: string) {
  await settle(() =>
    document.querySelectorAll<HTMLElement>("li button[aria-label='더 보기']")[index]?.click(),
  );
  await press("[role=menuitem]", name);
}

const press = async (selector: string, name: string) =>
  await settle(() =>
    [...document.querySelectorAll<HTMLElement>(selector)]
      .find(({ textContent }) => textContent === name)
      ?.click(),
  );

it("메뉴의 「버전 기록」은 그 줄의 챕터로 연다", async () => {
  const openHistory = vi.fn();
  await open([chapter("1화"), chapter("2화")], { openHistory });
  await choose(1, "버전 기록");
  expect(openHistory).toHaveBeenCalledExactlyOnceWith("2화");
});

it("지금 챕터는 저장하고 멈춘 뒤에 지우고, 지우지 못하면 이어 쓰게 하고 창에 알린다", async () => {
  const calls: string[] = [];
  const step = (name: string) => async () => {
    await Promise.resolve();
    calls.push(name);
  };
  const current = {
    chapterId: idOf("1화"),
    flush: step("저장"),
    pause: () => calls.push("멈춤"),
    resume: () => calls.push("이어 쓰기"),
  } as unknown as ChapterSession;
  server.remove.mockImplementation(async () => {
    await step("지우기")();
    throw new ConvexError({ code: "unauthenticated" });
  });
  const router = await open([chapter("1화"), chapter("2화")], { current });
  await choose(0, "지우기");
  await press("[role=alertdialog] button", "챕터 지우기");
  expect(calls).toEqual(["저장", "멈춤", "지우기", "이어 쓰기"]);
  expect(document.querySelector("[role=alertdialog] [role=alert]")?.textContent).toBe(
    codeMessage("unauthenticated"),
  );
  expect(router.state.location.pathname).toBe("/");
});

it.each([
  ["12화", "『12화』를"],
  ["봄밤", "『봄밤』을"],
  ["1부 3", "『1부 3』을"],
  ["끝(完)", "『끝(完)』를"],
  ["", "『제목 없음』을"],
])("「%s」에 받침에 맞는 조사를 붙인다", (title, expected) => {
  expect(titleAsObject({ title })).toBe(expected);
});

it("챕터가 없으면 그렇게 적고, 새 챕터를 만들 수 있다", async () => {
  await open([], {}, null);
  expect(document.body.textContent).toContain("챕터가 없습니다.");
  expect(document.querySelector<HTMLButtonElement>("[aria-label='새 챕터']")?.disabled).toBe(false);
});

it("새 챕터는 하나 큰 번호로 만들고, 원고에 제목 칸으로 가라고 알리며 연다", async () => {
  server.create.mockResolvedValue("새것");
  const router = await open([chapter("1화"), chapter("2화")]);
  await settle(() => document.querySelector<HTMLElement>("[aria-label='새 챕터']")?.click());
  expect(server.create).toHaveBeenCalledExactlyOnceWith({ projectId, title: "3화" });
  expect(router.state.location.pathname).toBe("/books/book/chapters/새것");
  expect(router.state.location.state.focusTitle).toBe(true);
});

it("제목이 비면 「제목 없음」이다", async () => {
  await open([{ ...chapter("1화"), title: "" }]);
  expect(textOf(0)).toBe("제목 없음");
});

it("쓰는 도중 로그인이 풀려도 목록이 남는다", async () => {
  await open([chapter("1화"), chapter("2화")]);
  server.list = new ConvexError({ code: "unauthenticated" });
  server.create.mockRejectedValue(server.list);
  await settle(() => document.querySelector<HTMLElement>("[aria-label='새 챕터']")?.click());
  expect(document.querySelector("[role=alert]")?.textContent).toBe(codeMessage("unauthenticated"));
  expect([textOf(0), textOf(1)]).toEqual(["1화", "2화"]);
});
