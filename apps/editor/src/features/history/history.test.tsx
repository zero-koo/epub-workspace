// @vitest-environment jsdom
/** 진짜 서버로는 만들기 어려운 상태와, 열지 않은 챕터의 기록. 나머지는 `e2e/history.spec.ts` 가 본다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookSession, ChapterSession, FlushResult } from "../../contracts.js";
import { compare } from "./compare/compare.js";
import { History } from "./index.js";
import { byDay, type Version } from "./versions.js";

const fake = vi.hoisted(() => ({
  call: (_name: string, _args: object): unknown => undefined,
  isConnected: true,
}));
vi.mock("convex/react", () => {
  const send = async (ref: never, args: object) =>
    await Promise.resolve(fake.call(getFunctionName(ref), args));
  const convex = {
    query: send,
    mutation: send,
    action: send,
    connectionState: () => ({ isWebSocketConnected: fake.isConnected }),
  };
  return { useConvex: () => convex, useQueries: () => ({}) };
});

/** jsdom 에는 워커가 없다. 진짜 워커는 `e2e/history.spec.ts` 가 본다. */
const aside = vi.hoisted(() => ({ isBroken: false }));
vi.mock("./compare/compareAside.js", () => ({
  compareAside: async (...docs: Parameters<typeof compare>) =>
    aside.isBroken ? await Promise.reject(new Error("워커가 죽었다")) : compare(docs[0], docs[1]),
}));

const OPEN = "open" as Id<"chapters">;
const OTHER = "other" as Id<"chapters">;
const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 28, 3);

const version = (number: number, savedAt = NOW - (100 - number) * MINUTE): Version => ({
  _id: `v${number}` as Id<"chapterVersions">,
  _creationTime: 0,
  projectId: "book" as Id<"projects">,
  chapterId: OPEN,
  version: number,
  bodyId: "body" as Id<"chapterBodies">,
  docSchemaVersion: 1,
  wordCount: 1,
  savedAt,
  source: "autosave",
});
const bodyOf = (text: string) => ({
  doc: JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  }),
  docSchemaVersion: 1,
});

type Answers = Record<string, (args: never) => unknown>;
const page = (...versions: Version[]) => ({ page: versions, isDone: true, continueCursor: "end" });
const ANSWERS: Answers = {
  "chapterOps:listVersions": () => page(version(3), version(2), version(1)),
  "chapterOps:getVersionBody": ({ versionId }: { versionId: string }) => bodyOf(`${versionId} 글`),
  "chapterOps:restore": () => ({ stale: false, version: 4, omittedImages: 0 }),
  "chapters:getBody": () => ({ ...bodyOf("되살린 글"), version: 4 }),
};
let calls: { name: string; args: object }[];
const callsOf = (name: string) => calls.filter((call) => call.name === name);
function answer(answers: Answers = {}) {
  const all = { ...ANSWERS, ...answers };
  fake.call = (name, args) => {
    calls.push({ name, args });
    return all[name]?.(args as never);
  };
}
const fail = () => Promise.reject(new Error("끊김"));
const never = () => new Promise(() => undefined);

let root: Root;
/** `act` 는 끝날 때 그린다. 그린 뒤에 시작하는 타이머까지 보내려면 몇 번 나눠야 한다. */
const step = async (run: () => void = () => undefined) => {
  for (const action of [run, () => undefined, () => undefined]) {
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 것이 그려진 뒤에 시간이 간다
    await Promise.resolve(
      act(async () => {
        action();
        await vi.advanceTimersByTimeAsync(300);
      }),
    );
  }
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly #report: (entries: { isIntersecting: boolean }[]) => void;
      constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
        this.#report = report;
      }
      observe = () => queueMicrotask(() => this.#report([{ isIntersecting: true }]));
      disconnect = vi.fn();
    },
  );
  // jsdom 에 없다. 창을 닫을 때 초점이 돌아갈 버튼이 보이는지 묻는다.
  HTMLElement.prototype.checkVisibility = () => true;
  calls = [];
  fake.isConnected = true;
  aside.isBroken = false;
  answer();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});

afterEach(async () => {
  await step(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function createSession(result: FlushResult = "saved", isEditable = true) {
  const session = {
    chapterId: OPEN,
    editor: { isEditable } as ChapterSession["editor"],
    status: { kind: "saved" as const, savedAt: null },
    baseVersion: 3,
    flush: vi.fn(async () => await Promise.resolve(result)),
    replaceBody: vi.fn((_doc: unknown, base: number) => {
      session.baseVersion = base;
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    titleDraft: null,
    isUnsaved: () => result !== "saved",
  };
  return session;
}

async function open(chapterId: Id<"chapters">, book: Partial<BookSession>) {
  const onClose = vi.fn();
  const session: BookSession = {
    projectId: "book" as Id<"projects">,
    current: null,
    statuses: new Map(),
    flushAll: vi.fn(async () => await Promise.resolve({ unsaved: [] })),
    openHistory: vi.fn(),
    openBookInfo: vi.fn(),
    openExport: vi.fn(),
    setLocalBackup: vi.fn(),
    ...book,
  };
  const draw = async (isOpen: boolean) => {
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <History book={session} chapterId={chapterId} onClose={onClose} open={isOpen} />
        ),
      }),
      history: createMemoryHistory(),
    });
    await step(() => root.render(<RouterProvider router={router as never} />));
  };
  await draw(true);
  return { onClose, close: async () => await draw(false) };
}

const windowText = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const options = () => document.querySelectorAll("[role=option]");
const oldText = () => document.querySelector("section")?.textContent ?? "";
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].findLast(
    ({ textContent }) => textContent === name,
  )!;
const press = async (name: string) => await step(() => button(name).click());

describe("상태", () => {
  it("목록과 본문을 따로 기다린다", async () => {
    answer({ "chapterOps:listVersions": never });
    await open(OPEN, { current: createSession() });
    expect(windowText()).toContain("기록을 불러오는 중");
    expect(button("현재로 복원").disabled).toBe(true);
    await step(() => root.unmount());

    root = createRoot(document.querySelector("div")!);
    answer({ "chapterOps:getVersionBody": never });
    await open(OPEN, { current: createSession() });
    expect(options()).toHaveLength(3);
    expect(oldText()).toContain("글을 불러오는 중");
  });

  it("목록을 못 받으면 그 자리에 알리고 다시 받는다", async () => {
    answer({ "chapterOps:listVersions": fail });
    await open(OPEN, { current: createSession() });
    expect(windowText()).toContain("불러오지 못했습니다.");
    answer();
    await press("다시 시도");
    expect(options()).toHaveLength(3);
    expect(windowText()).not.toContain("불러오지 못했습니다.");
  });

  it("본문을 못 받아도 목록은 남고 본문만 다시 받는다", async () => {
    answer({ "chapterOps:getVersionBody": fail });
    await open(OPEN, { current: createSession() });
    expect(options()).toHaveLength(3);
    expect(oldText()).toContain("불러오지 못했습니다.");
    answer();
    await press("다시 시도");
    expect(oldText()).toContain("v2 글");
    expect(callsOf("chapterOps:listVersions")).toHaveLength(1);
  });

  it("다음 쪽을 못 받으면 받은 것은 남고 같은 쪽을 다시 받는다", async () => {
    let isBroken = true;
    answer({
      "chapterOps:listVersions": ({
        paginationOpts: { cursor },
      }: {
        paginationOpts: { cursor: string | null };
      }) => {
        if (cursor === null) {
          return { page: [version(3), version(2)], isDone: false, continueCursor: "next" };
        }
        return isBroken ? fail() : page(version(1));
      },
    });
    await open(OPEN, { current: createSession() });
    expect(options()).toHaveLength(2);
    expect(windowText()).toContain("불러오지 못했습니다.");
    isBroken = false;
    await press("다시 시도");
    expect(options()).toHaveLength(3);
    const cursors = callsOf("chapterOps:listVersions").map(
      ({ args }) => (args as { paginationOpts: { cursor: string | null } }).paginationOpts.cursor,
    );
    expect(cursors).toEqual([null, "next", "next"]);
  });

  it("더 새 버전의 편집기에서 쓴 글은 보이지 않는다", async () => {
    answer({
      "chapterOps:getVersionBody": () => ({ ...bodyOf("모르는 글"), docSchemaVersion: 99 }),
    });
    await open(OPEN, { current: createSession() });
    expect(oldText()).toContain("새 버전의 편집기에서 쓴 글입니다. 새로고침해 주세요.");
    expect(oldText()).not.toContain("모르는 글");
  });
});

describe("지금 글과 달라진 곳", () => {
  const flip = async () =>
    await step(() => document.querySelector<HTMLElement>("[role=switch]")?.click());
  const choose = async (index: number) =>
    await step(() => (options()[index] as HTMLElement).click());

  it("기록을 바꾸면 그 기록과 다시 견주고, 지금 글은 한 번만 받는다", async () => {
    await open(OPEN, { current: createSession() });
    await flip();
    expect(oldText()).toBe("v2v3 글");
    expect(windowText()).toContain("1곳");
    await choose(2);
    expect(oldText()).toBe("v1v3 글");
    await flip();
    expect(oldText()).toBe("v1 글");
    const asked = callsOf("chapterOps:getVersionBody").map(
      ({ args }) => (args as { versionId: string }).versionId,
    );
    expect(asked).toEqual(["v2", "v3", "v1"]);
  });

  it("지금 글이 더 새 버전의 편집기에서 쓴 글이면 견주지 않고 알린다", async () => {
    answer({
      "chapterOps:getVersionBody": ({ versionId }: { versionId: string }) => ({
        ...bodyOf(`${versionId} 글`),
        docSchemaVersion: versionId === "v3" ? 99 : 1,
      }),
    });
    await open(OPEN, { current: createSession() });
    expect(oldText()).toBe("v2 글");
    await flip();
    expect(oldText()).toContain("새 버전의 편집기에서 쓴 글입니다.");
    await flip();
    expect(oldText()).toBe("v2 글");
    expect(button("현재로 복원").disabled).toBe(false);
  });

  it("견주지 못하면 알리고 다시 시도한다", async () => {
    aside.isBroken = true;
    await open(OPEN, { current: createSession() });
    await flip();
    expect(oldText()).toContain("불러오지 못했습니다.");
    aside.isBroken = false;
    await press("다시 시도");
    expect(oldText()).toBe("v2v3 글");
  });

  it("견줄 기록이 없으면 스위치도 없다", async () => {
    answer({ "chapterOps:listVersions": () => page(version(3)) });
    await open(OPEN, { current: createSession() });
    expect(document.querySelector("[role=switch]")).toBeNull();
  });
});

describe("현재로 복원", () => {
  it("원고를 멈추고, 먼저 저장하고, 본 버전을 기준으로 되돌린 뒤 놓는다", async () => {
    const current = createSession();
    const { onClose, close } = await open(OPEN, { current });
    expect(current.pause).toHaveBeenCalledOnce();
    expect(current.flush).toHaveBeenCalledOnce();
    await press("현재로 복원");
    expect(callsOf("chapterOps:restore")).toEqual([
      { name: "chapterOps:restore", args: { versionId: "v2", baseVersion: 3 } },
    ]);
    expect(current.replaceBody).toHaveBeenCalledExactlyOnceWith(expect.anything(), 4);
    expect(onClose).toHaveBeenCalledOnce();
    expect(current.resume).not.toHaveBeenCalled();
    await close();
    expect(current.resume).toHaveBeenCalledOnce();
  });

  it.each<[Exclude<FlushResult, "saved">, string]>([
    ["offline", "서버와 이어지지 않아"],
    ["stale", "어느 글을 둘지 먼저 골라 주세요."],
    ["rejected", "원고 위 안내대로 고쳐 주세요."],
  ])("저장하지 못한 글이 %s 면 되돌리지 않고 알린다", async (result, message) => {
    const { onClose } = await open(OPEN, { current: createSession(result) });
    await press("현재로 복원");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(message);
    expect(callsOf("chapterOps:restore")).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("답을 기다리는 동안 창을 닫으면 그 뒤에 쓴 글을 덮지 않고, 다른 창도 닫지 않는다", async () => {
    let finish: (value: unknown) => void = () => undefined;
    answer({
      "chapterOps:restore": () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const current = createSession();
    const { onClose, close } = await open(OPEN, { current });
    await press("현재로 복원");
    await close();
    expect(current.resume).toHaveBeenCalledOnce();
    await step(() => finish({ stale: false, version: 4, omittedImages: 0 }));
    expect(current.replaceBody).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("복구 제안이 멈춰 둔 원고는 닫을 때 풀지 않는다", async () => {
    const current = createSession("saved", false);
    const { close } = await open(OPEN, { current });
    await close();
    expect(current.resume).not.toHaveBeenCalled();
  });
});

it("기록을 남기는 사이 다른 곳에서 바뀌었으면 남기지 않고 알리고, 다시 누르면 바뀐 글을 남긴다", async () => {
  answer({
    "chapters:getBody": () => ({ ...bodyOf("다른 곳의 글"), version: 4 }),
    "chapters:saveManual": () => ({ stale: false, version: 5 }),
  });
  const current = createSession();
  await open(OPEN, { current });
  await press("기록 남기기…");
  await press("기록 남기기");
  expect(callsOf("chapters:saveManual")).toEqual([]);
  expect(document.querySelector("[role=alert]")?.textContent).toContain(
    "다른 곳에서 바뀌었습니다.",
  );
  await press("기록 남기기");
  expect(callsOf("chapters:saveManual")[0]?.args).toMatchObject({ baseVersion: 4 });
  expect(current.replaceBody).toHaveBeenLastCalledWith(expect.anything(), 5);
});

it.each(["현재로 복원", "새 챕터로 복원", "기록 남기기"])(
  "끊겨 있으면 %s 을 쌓아 두지 않고 알린다",
  async (name) => {
    await open(OPEN, { current: createSession() });
    fake.isConnected = false;
    if (name === "기록 남기기") {
      await press("기록 남기기…");
    }
    await press(name);
    expect(document.querySelector("[role=alert]")?.textContent).toContain("서버와 이어지지 않아");
    expect(calls.filter((call) => /restore|saveManual/u.test(call.name))).toEqual([]);
  },
);

it("창을 연 뒤 제목만 저장됐어도, 그 사이 다른 탭이 저장한 본문을 덮지 않는다", async () => {
  const flush = vi.fn<() => Promise<FlushResult>>();
  flush.mockResolvedValueOnce("offline").mockResolvedValue("saved");
  answer({ "chapterOps:restore": () => ({ stale: true, version: 4, omittedImages: 0 }) });
  const current = { ...createSession(), flush };
  await open(OPEN, { current });
  await press("현재로 복원");
  expect(callsOf("chapterOps:restore")[0]?.args).toMatchObject({ baseVersion: 3 });
  expect(windowText()).toContain("다른 곳에서 바뀌었습니다. 목록을 새로 불러왔습니다.");
});

describe("열지 않은 챕터", () => {
  it("그 챕터를 복원하고 열린 원고는 건드리지 않는다", async () => {
    answer({ "chapterOps:listVersions": () => page(version(7), version(6)) });
    const current = createSession();
    await open(OTHER, { current });
    expect(callsOf("chapterOps:listVersions")[0]?.args).toMatchObject({ chapterId: OTHER });
    await press("현재로 복원");
    expect(callsOf("chapterOps:restore").map(({ args }) => args)).toEqual([
      { versionId: "v6", baseVersion: 7 },
    ]);
    expect(current.pause).not.toHaveBeenCalled();
    expect(current.replaceBody).not.toHaveBeenCalled();
  });

  it("옮겨 오며 저장하지 못한 글이 남아 있으면 되돌리지 않는다", async () => {
    const flushAll = async () =>
      await Promise.resolve({ unsaved: [{ chapterId: OTHER, reason: "offline" as const }] });
    await open(OTHER, { current: createSession(), flushAll });
    await press("현재로 복원");
    expect(callsOf("chapterOps:restore")).toEqual([]);
    expect(windowText()).toContain("서버와 이어지지 않아 멈췄습니다.");
  });
});

it("기록을 저장한 날로 묶고, 다른 해는 연도를 적는다", () => {
  const at = (year: number, day: number) => new Date(year, 11, day, 12).getTime();
  const now = at(2026, 28);
  const versions = [version(4, at(2026, 28)), version(3, at(2026, 28)), version(2, at(2025, 28))];
  expect(byDay(versions, now)).toEqual([
    { label: "12월 28일", versions: versions.slice(0, 2) },
    { label: "2025년 12월 28일", versions: versions.slice(2) },
  ]);
});
