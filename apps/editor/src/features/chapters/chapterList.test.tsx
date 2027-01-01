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
import type { Chapter } from "./chapter.js";
import { ChapterList } from "./index.js";

const server = vi.hoisted(() => ({
  list: undefined as unknown,
  parts: undefined as unknown,
  create: vi.fn(),
  remove: vi.fn(),
  merge: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => ({
    mutation: (_: unknown, args: unknown) => server.merge(args),
    connectionState: () => ({ isWebSocketConnected: true }),
  }),
  useQueries: (queries: Record<string, { query: FunctionReference<"query"> }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query }]) => [
        key,
        getFunctionName(query) === "parts:list" ? server.parts : server.list,
      ]),
    ),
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
  server.parts = [];
  localStorage.clear();
  server.create.mockReset();
  server.remove.mockReset();
  server.merge.mockReset();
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
  HTMLElement.prototype.checkVisibility = () => true;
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

async function chooseNew(name: string) {
  await settle(() => document.querySelector<HTMLElement>("[aria-label='새로 만들기']")?.click());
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

it("챕터가 없으면 그렇게 적고, 새 챕터를 만들 수 있다", async () => {
  await open([], {}, null);
  expect(document.body.textContent).toContain("챕터가 없습니다.");
  expect(document.querySelector<HTMLButtonElement>("[aria-label='새로 만들기']")?.disabled).toBe(
    false,
  );
});

it("새 챕터는 하나 큰 번호로 만들고, 원고에 제목 칸으로 가라고 알리며 연다", async () => {
  server.create.mockResolvedValue("새것");
  const router = await open([chapter("1화"), chapter("2화")]);
  await chooseNew("새 챕터");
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
  await chooseNew("새 챕터");
  expect(document.querySelector("[role=alert]")?.textContent).toBe(codeMessage("unauthenticated"));
  expect([textOf(0), textOf(1)]).toEqual(["1화", "2화"]);
});

it.each(["1화", "2화"])(
  "합칠 두 챕터 가운데 『%s』에 저장하지 못한 글이 있으면 합치지 않고 알린다",
  async (held) => {
    const flushAll = vi.fn().mockResolvedValue({
      unsaved: [{ chapterId: idOf(held), reason: "stale" }],
    });
    await open([chapter("1화"), chapter("2화")], { flushAll }, idOf("3화"));
    await choose(1, "앞 챕터에 합치기");
    expect(server.merge).not.toHaveBeenCalled();
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      `『${held}』에 저장하지 못한 글이 있어 합치지 않았습니다.`,
    );
  },
);

it("합치지 않는 챕터에 저장하지 못한 글이 있으면 그대로 합친다", async () => {
  server.merge.mockResolvedValue({ version: 2, at: 1 });
  const flushAll = vi.fn().mockResolvedValue({
    unsaved: [{ chapterId: idOf("3화"), reason: "rejected" }],
  });
  await open([chapter("1화"), chapter("2화"), chapter("3화")], { flushAll }, idOf("3화"));
  await choose(1, "앞 챕터에 합치기");
  expect(server.merge).toHaveBeenCalledExactlyOnceWith({ chapterId: "2화", into: "1화" });
  expect(document.querySelector("[role=alert]")).toBeNull();
});

it("복구 제안이 멈춰 둔 원고는 합치지 않는다", async () => {
  const current = {
    chapterId: idOf("1화"),
    editor: { isEditable: false },
  } as unknown as ChapterSession;
  await open([chapter("1화"), chapter("2화")], { current });
  await choose(1, "앞 챕터에 합치기");
  expect(server.merge).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alert]")?.textContent).toContain(
    "『1화』에 저장하지 못한 글",
  );
});

it("첫 챕터는 합칠 앞 챕터가 없다", async () => {
  await open([chapter("1화"), chapter("2화")]);
  await choose(0, "앞 챕터에 합치기");
  expect(server.merge).not.toHaveBeenCalled();
});

it.each([
  ["text-too-long", "합치면 챕터가 너무 깁니다."],
  ["too-many-images", "합치면 이미지가 너무 많습니다. 한 챕터는 500장까지입니다."],
])("서버가 %s 로 거절하면 합친 글의 상한이라고 알리고 챕터를 옮기지 않는다", async (code, text) => {
  server.merge.mockRejectedValue(new ConvexError({ code }));
  const flushAll = vi.fn().mockResolvedValue({ unsaved: [] });
  const router = await open([chapter("1화"), chapter("2화")], { flushAll }, idOf("2화"));
  await choose(1, "앞 챕터에 합치기");
  const alert = document.querySelector("[role=alert]")?.textContent;
  expect(alert).toContain(text);
  expect(alert).toContain("아무것도 바꾸지 않았습니다.");
  expect(router.state.location.pathname).toBe("/");
});

const partOf = (title: string, names: string[]) => ({
  partId: title,
  title,
  chapterIds: names.map(idOf),
});
/** 부의 줄의 글. 보이는 수와 읽어 주는 수가 이어진다. */
const partLine = (title: string, count: number) => `${title}${count}챕터 ${count}개`;
const lineNames = () =>
  [...document.querySelectorAll("li :is(a, button[aria-expanded]:not([aria-haspopup]))")].map(
    ({ textContent }) => textContent,
  );

it.each([
  ["부 안", "2화", "1부"],
  ["부 밖", "1화", null],
])("지금 챕터가 %s이면 새 챕터도 거기에 만든다", async (_, current, partId) => {
  server.create.mockResolvedValue("새것");
  server.parts = [{ chapterId: idOf("1화") }, partOf("1부", ["2화"])];
  await open([chapter("1화"), chapter("2화")], {}, idOf(current));
  await chooseNew("새 챕터");
  expect(server.create).toHaveBeenCalledExactlyOnceWith({ projectId, title: "3화", partId });
});

it("부가 있으면 깊이를 알리고, 없으면 지금과 같은 목록이다", async () => {
  const levels = () =>
    [...document.querySelectorAll("li")].map((line) => line.getAttribute("aria-level"));
  await open([chapter("1화"), chapter("2화")]);
  expect(levels()).toEqual([null, null]);
  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  server.parts = [partOf("1부", ["1화"]), { chapterId: idOf("2화") }];
  await open([chapter("1화"), chapter("2화")]);
  expect(levels()).toEqual(["1", "2", "1"]);
});

it("챕터가 없어도 부가 있으면 부를 보인다", async () => {
  server.parts = [partOf("1부", [])];
  await open([], {}, null);
  expect(lineNames()).toEqual([partLine("1부", 0)]);
  expect(document.body.textContent).not.toContain("챕터가 없습니다.");
});

it("접은 부는 이 기기에 책마다 남는다", async () => {
  server.parts = [partOf("1부", ["1화", "2화"])];
  await open([chapter("1화"), chapter("2화")], {}, null);
  await press("button[aria-expanded]", partLine("1부", 2));
  expect(lineNames()).toEqual([partLine("1부", 2)]);
  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  await open([chapter("1화"), chapter("2화")], {}, null);
  expect(lineNames()).toEqual([partLine("1부", 2)]);

  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  const other = { projectId: "other" as Id<"projects"> };
  await open([chapter("1화"), chapter("2화")], other, null);
  expect(lineNames()).toEqual([partLine("1부", 2), "1화", "2화"]);
});

it("부를 불러오지 못하면 목록 대신 알린다", async () => {
  server.parts = new Error("서버");
  await open([chapter("1화")]);
  expect(document.body.textContent).toContain("챕터 목록을 불러오지 못했습니다.");
  expect(document.querySelectorAll("li")).toHaveLength(0);
});

it("챕터와 부를 더해 8,192줄이어도 보이는 줄만 그린다", async () => {
  const chapters = Array.from({ length: 8092 }, (_, index) => chapter(`${index}`));
  server.parts = Array.from({ length: 100 }, (_, index) =>
    partOf(
      `부 ${index}`,
      chapters.slice(index * 81, index === 99 ? undefined : (index + 1) * 81).map(({ _id }) => _id),
    ),
  );
  await open(chapters, {}, idOf("0"));
  const count = document.querySelectorAll("li").length;
  expect(count).toBeGreaterThan(10);
  expect(count).toBeLessThan(60);
});
