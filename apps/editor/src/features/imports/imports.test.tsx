// @vitest-environment jsdom
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ImportSummary, ImportView } from "@epub/backend/convex/imports.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { uploadFile } from "../../lib/upload.js";
import type { BookInfoProps } from "../bookInfo/index.js";
import { ImportProgress, ImportReport, useStartImport } from "./index.js";

const send = vi.hoisted(() => vi.fn<typeof uploadFile>());
vi.mock("../../lib/upload.js", async (original) => ({
  ...(await original<object>()),
  uploadFile: send,
}));
vi.mock("../bookInfo/index.js", () => ({
  BookInfo: ({ open }: BookInfoProps) => (open ? <p>책 정보 서랍</p> : null),
}));

type ImportId = Id<"imports">;
const id = (name: string) => name as ImportId;
const PROJECT = "p" as Id<"projects">;
const HOUR = 60 * 60 * 1000;

/** 질의의 이름과 인자마다 답을 갖는 서버. `Error` 면 던진다. */
const answers = new Map<string, unknown>();
const listeners = new Set<() => void>();
const actions = {
  "imports:requestUpload": vi.fn(),
  "imports:begin": vi.fn(),
  "imports:cancel": vi.fn(),
};
const keyOf = (name: string, args: object) => `${name} ${JSON.stringify(args)}`;
const call = async (ref: FunctionReference<"action" | "mutation">, args: object) =>
  await actions[getFunctionName(ref) as keyof typeof actions](args);
const client = {
  watchQuery: (ref: FunctionReference<"query">, args: object) => ({
    onUpdate: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    localQueryResult: () => {
      const answer = answers.get(keyOf(getFunctionName(ref), args));
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    journal: () => undefined,
  }),
  mutation: call,
  action: call,
} as unknown as ConvexReactClient;

let root: Root;
let startImport: (files: File[]) => void;

/** 한 가지를 하고 화면이 다 바뀔 때까지 기다린다. `act` 가 주는 것은 Promise 가 아니라 thenable 이다. */
const settle = async (change: () => void) => await Promise.resolve(act(async () => change()));
const reply = async (name: string, args: object, answer: unknown) =>
  await settle(() => {
    answers.set(keyOf(name, args), answer);
    for (const listener of listeners) {
      listener();
    }
  });
const list = async (...rows: ImportSummary[]) => await reply("imports:list", {}, rows);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  localStorage.clear();
  answers.clear();
  send.mockReset().mockResolvedValue(undefined);
  actions["imports:requestUpload"].mockReset().mockResolvedValue({ importId: "a", uploadUrl: "u" });
  actions["imports:begin"].mockReset().mockResolvedValue("pending");
  actions["imports:cancel"].mockReset().mockResolvedValue("failed");
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => await settle(() => root.unmount()));

function Starter() {
  startImport = useStartImport();
  return <h1>서재</h1>;
}

async function show(screen: ReactNode) {
  const rootRoute = createRootRoute({
    component: () => <ConvexProvider client={client}>{screen}</ConvexProvider>,
  });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/" }),
    createRoute({ getParentRoute: () => rootRoute, path: "/imports/$importId" }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await settle(() => root.render(<RouterProvider router={router as never} />));
}
const showProgress = async () =>
  await show(
    <>
      <Starter />
      <ImportProgress />
    </>,
  );

const text = () => document.body.textContent;
/** 막대는 화면 읽기 프로그램에 줄 글자를 숨겨 둔다. */
const lines = () =>
  [...document.querySelectorAll("section li")].map((line) => {
    const copy = line.cloneNode(true) as Element;
    copy.querySelector("[role=progressbar]")?.remove();
    return copy.textContent;
  });
const control = (label: string) => {
  const found = [...document.querySelectorAll<HTMLElement>("button, a")].find(
    (element) => (element.ariaLabel ?? element.textContent) === label,
  );
  if (found === undefined) {
    throw new Error(`「${label}」 이 없다`);
  }
  return found;
};
const press = async (label: string) =>
  await settle(() => {
    control(label).focus();
    control(label).click();
  });

const done = (name: string, over: object = {}): ImportSummary => ({
  importId: id(name),
  status: "done",
  finishedAt: Date.now() - HOUR,
  projectId: PROJECT,
  title: "봄밤",
  warningCount: 0,
  ...over,
});
const failed = (name: string, error: string): ImportSummary => ({
  importId: id(name),
  status: "failed",
  finishedAt: Date.now() - HOUR,
  error,
});

const finished = { status: "done", finishedAt: Date.now(), projectId: PROJECT } as const;
const viewOf = (value: ImportView["progress"]): ImportView => ({
  progress: value,
  warnings: [],
  omittedWarnings: 0,
});

it("불러오는 중이거나 가져오기가 없으면 창이 없다", async () => {
  await showProgress();
  expect(document.querySelector("section")).toBeNull();
  await list();
  expect(document.querySelector("section")).toBeNull();
});

it("목록을 못 받으면 알리고 다시 시도한다", async () => {
  await showProgress();
  await reply("imports:list", {}, new Error("비밀"));
  expect(document.querySelector("[role=alert]")?.textContent).toBe(
    "가져오는 책의 상태를 불러오지 못했습니다. 가져오기는 계속됩니다.",
  );
  answers.set(keyOf("imports:list", {}), [done("a")]);
  await press("다시 시도");
  expect(lines()).toEqual(["가져온 책『봄밤』을 가져왔습니다.보고서 보기"]);
  expect(document.activeElement?.textContent).toBe("서재");
});

it("서버의 상태마다 S §7 의 문구를 보인다", async () => {
  actions["imports:begin"].mockRejectedValue(new ConvexError({ code: "file-not-uploaded" }));
  await showProgress();
  await list(
    { importId: id("a"), status: "awaiting-upload" },
    { importId: id("b"), status: "pending" },
    { importId: id("c"), status: "parsing" },
    { importId: id("d"), status: "persisting" },
    done("e", { warningCount: 1204 }),
    failed("f", "drm-protected"),
    failed("g", "worker-unreachable"),
  );
  expect(lines()).toEqual([
    "가져오는 중인 책다른 탭에서 올리는 중이거나 올리기가 끊겼습니다.올리기 그만두기",
    "가져오는 중인 책차례를 기다리는 중",
    "가져오는 중인 책책을 읽는 중",
    "가져오는 중인 책챕터를 저장하는 중",
    "가져온 책『봄밤』을 가져왔습니다.확인할 것 1,204건보고서 보기",
    "가져오지 못한 책복사 방지(DRM)가 걸린 책이라 가져올 수 없습니다.",
    "가져오지 못한 책가져오지 못했습니다. 잠시 뒤에 다시 골라 주세요.다시 고르기",
  ]);
});

it("올리는 동안 퍼센트를 보이고, 서버가 이어받으면 탭을 닫아도 된다고 한다", async () => {
  const sending = Promise.withResolvers<void>();
  send.mockImplementation(async (_url, _file, { onProgress } = {}) => {
    onProgress?.(0.42);
    await sending.promise;
  });
  await showProgress();
  await list();
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  expect(lines()).toEqual(["봄밤.epub올리는 중 42%그만두기"]);
  const leave = new Event("beforeunload", { cancelable: true });
  globalThis.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);

  await settle(() => sending.resolve());
  await list({ importId: id("a"), status: "parsing" });
  expect(lines()).toEqual(["봄밤.epub책을 읽는 중이제 이 탭을 닫아도 됩니다."]);
  const leaveLater = new Event("beforeunload", { cancelable: true });
  globalThis.dispatchEvent(leaveLater);
  expect(leaveLater.defaultPrevented).toBe(false);
});

it("자리를 청한 답보다 목록이 먼저 와도 남의 올리기로 보지 않는다", async () => {
  const reserving = Promise.withResolvers<object>();
  actions["imports:requestUpload"].mockReturnValue(reserving.promise);
  send.mockReturnValue(new Promise(() => undefined));
  await showProgress();
  await list();
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  await list({ importId: id("a"), status: "awaiting-upload" });
  expect(actions["imports:begin"]).not.toHaveBeenCalled();
  expect(lines()).toHaveLength(1);
  await settle(() => reserving.resolve({ importId: "a", uploadUrl: "u" }));
  expect(actions["imports:begin"]).not.toHaveBeenCalled();
  expect(lines()).toHaveLength(1);
});

it("뒤에 고른 같은 파일은 앞의 줄을 따라간다", async () => {
  await showProgress();
  await list({ importId: id("first"), status: "parsing" });
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  const view: ImportView = {
    progress: { status: "duplicate", finishedAt: 0, duplicateOf: id("first") },
    warnings: [],
    omittedWarnings: 0,
  };
  await reply("imports:get", { importId: "a" }, view);
  expect(lines()).toEqual(["가져오는 중인 책책을 읽는 중같은 파일을 이미 가져오는 중입니다."]);
});

it("진행 중이던 것이 목록에서 빠지면 결과를 물어 보인다", async () => {
  await showProgress();
  await list({ importId: id("a"), status: "persisting" });
  await list();
  await reply(
    "imports:get",
    { importId: "a" },
    {
      progress: { status: "done", finishedAt: Date.now(), projectId: PROJECT },
      warnings: [{ code: "link-removed", message: "" }],
      omittedWarnings: 2,
    },
  );
  await reply("projects:get", { projectId: PROJECT }, { title: "나무" });
  expect(lines()).toEqual(["가져온 책『나무』를 가져왔습니다.확인할 것 3건보고서 보기"]);

  await reply("projects:get", { projectId: PROJECT }, new ConvexError({ code: "not-found" }));
  expect(document.querySelector("section")).toBeNull();
});

it("닫은 줄과 하루가 지난 줄은 다시 나오지 않고, 초점은 창이나 제목으로 간다", async () => {
  await showProgress();
  await list(
    done("a"),
    failed("b", "file-empty"),
    done("old", { finishedAt: Date.now() - 25 * HOUR }),
  );
  expect(lines()).toHaveLength(2);
  await press("닫기");
  expect(lines()).toEqual(["가져오지 못한 책빈 파일입니다."]);
  expect(document.activeElement?.ariaLabel).toBe("가져오기 접기");
  await press("닫기");
  expect(document.querySelector("section")).toBeNull();
  expect(document.activeElement?.textContent).toBe("서재");

  await settle(() => root.unmount());
  root = createRoot(document.querySelector("div")!);
  await showProgress();
  expect(document.querySelector("section")).toBeNull();
});

it("켜 둔 채 하루가 지난 줄은 사라진다", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  await showProgress();
  await list(done("a", { finishedAt: Date.now() }));
  await settle(() => vi.advanceTimersByTime(23 * HOUR));
  expect(lines()).toHaveLength(1);
  await settle(() => vi.advanceTimersByTime(HOUR));
  expect(document.querySelector("section")).toBeNull();
  vi.useRealTimers();
});

it("접으면 한 줄로 알리고, 새로 고르면 다시 펼친다", async () => {
  await showProgress();
  await list({ importId: id("b"), status: "parsing" });
  await press("가져오기 접기");
  expect(lines()).toEqual([]);
  expect(document.querySelector("section [role=status]")?.textContent).toBe("1권 가져오는 중");
  send.mockReturnValue(new Promise(() => undefined));
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  expect(lines()).toHaveLength(2);
});

it("이 탭에서 가져온 책을 휴지통으로 옮기거나 영구히 지우면 줄이 없어진다", async () => {
  await showProgress();
  await list();
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  await list(done("a"));
  expect(lines()).toEqual(["봄밤.epub『봄밤』을 가져왔습니다.보고서 보기"]);
  await list();
  expect(document.querySelector("section")).toBeNull();
  await reply("imports:get", { importId: "a" }, viewOf(finished));
  await reply("projects:get", { projectId: PROJECT }, new ConvexError({ code: "not-found" }));
  expect(document.querySelector("section")).toBeNull();
  await reply("imports:get", { importId: "a" }, new ConvexError({ code: "not-found" }));
  expect(document.querySelector("section")).toBeNull();
});

it("다른 탭에서 그만둔 올리기는 이 탭에서도 멈춘다", async () => {
  send.mockReturnValue(new Promise(() => undefined));
  await showProgress();
  await list();
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  await list({ importId: id("a"), status: "awaiting-upload" });
  await list(failed("a", "upload-not-finished"));
  expect(send.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  expect(lines()).toEqual(["봄밤.epub올리기가 끝나지 않았습니다. 다시 골라 주세요.다시 고르기"]);
  expect(actions["imports:cancel"]).not.toHaveBeenCalled();
});

it("다시 고른 파일을 가져올 수 없으면 까닭을 알리고 줄을 둔다. 되면 줄을 바꾸고 초점은 창에 남는다", async () => {
  send.mockReturnValue(new Promise(() => undefined));
  await showProgress();
  await list(failed("b", "worker-failed"));
  const input = () => document.querySelector<HTMLInputElement>("input[type=file]")!;
  const choose = async (name: string) => {
    await press("다시 고르기");
    Object.defineProperty(input(), "files", {
      value: [new File(["x"], name)],
      configurable: true,
    });
    await settle(() => input().dispatchEvent(new Event("change", { bubbles: true })));
  };
  await choose("글.pdf");
  expect(document.querySelector("section [role=alert]")?.textContent).toBe(
    "글.pdf: EPUB 파일이 아니거나 파일이 깨졌습니다.",
  );
  expect(lines()).toHaveLength(1);
  await choose("새.epub");
  expect(document.querySelector("section [role=alert]")).toBeNull();
  expect(lines()).toEqual(["새.epub올리는 중그만두기"]);
  expect(document.activeElement?.ariaLabel).toBe("가져오기 접기");
});

it("누르던 버튼이 저절로 사라지면 초점은 창에 남고, 보고서로 가면 그 제목으로 간다", async () => {
  const sending = Promise.withResolvers<void>();
  send.mockReturnValue(sending.promise);
  await showProgress();
  await list(done("b"));
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  await settle(() => control("그만두기").focus());
  await settle(() => sending.resolve());
  expect(document.activeElement?.ariaLabel).toBe("가져오기 접기");
  await press("보고서 보기");
  expect(lines()).toHaveLength(1);
  expect(document.activeElement?.tagName).toBe("H1");
});

it("많으면 모두 보이고 접힌 머리글이 권수를 센다", async () => {
  await showProgress();
  await list(
    ...["a", "b", "c"].map((name) => ({ importId: id(name), status: "parsing" }) as const),
    ...["d", "e", "f", "g", "h"].map((name) => done(name)),
    ...["i", "j", "k", "l", "m"].map((name) => failed(name, "file-empty")),
  );
  expect(lines()).toHaveLength(13);
  expect(document.querySelector("section p")?.textContent).toBe("3권 가져오는 중");
});

it("로그인이 풀려도 던지지 않고 마지막 줄을 둔다", async () => {
  await showProgress();
  await list(done("a"));
  await reply("imports:list", {}, new ConvexError({ code: "unauthenticated" }));
  expect(lines()).toHaveLength(1);
});

const IMPORT = { importId: "a" };
const showReport = async () => await show(<ImportReport importId={id("a")} />);
const chapter = (name: string, title: string) =>
  ({ _id: name, title }) as unknown as Doc<"chapters">;
async function report(warnings: ImportView["warnings"], omittedWarnings = 0) {
  await reply("imports:get", IMPORT, {
    progress: { status: "done", finishedAt: 0, projectId: PROJECT },
    warnings,
    omittedWarnings,
  } satisfies ImportView);
  await reply("projects:get", { projectId: PROJECT }, { title: "봄밤" });
  await reply("chapters:list", { projectId: PROJECT }, [chapter("c1", "1화"), chapter("c2", "")]);
}
const progress = async (value: ImportView["progress"]) =>
  await reply("imports:get", IMPORT, { progress: value, warnings: [], omittedWarnings: 0 });
const groups = () => [...document.querySelectorAll("h2")].map(({ textContent }) => textContent);
const at = (name: string) => ({ chapterId: name as Id<"chapters"> });

it("보고서는 불러오는 동안 200ms 뒤에 회색 판을 보인다", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await showReport();
  expect(document.querySelector("[aria-busy=true]")?.childElementCount).toBe(0);
  await settle(() => vi.advanceTimersByTime(200));
  expect(document.querySelector("[aria-busy=true]")?.textContent).toBe("보고서를 불러오는 중");
  vi.useRealTimers();
});

it("끝나지 않은 가져오기는 단계를 보이다가 그 자리에서 보고서가 된다", async () => {
  await showReport();
  await progress({ status: "awaiting-upload" });
  expect(text()).not.toContain("끊겼습니다");
  const status = document.querySelector("main [role=status]");
  await progress({ status: "persisting" });
  expect(text()).toContain("챕터를 저장하는 중");
  await report([]);
  expect(document.querySelector("h1")?.textContent).toBe("봄밤");
  expect(document.querySelector("[role=status]")?.textContent).toBe("챕터 2개");
  expect(document.querySelector("[role=status]")).toBe(status);
  expect(text()).toContain("빠지거나 바뀐 내용이 없습니다.");
  expect(control("편집기에서 열기").getAttribute("href")).toBe("/books/p");
});

it("이 탭이 올리는 중이면 보고서도 퍼센트를, 끊겼으면 그 말을 보인다", async () => {
  const sending = Promise.withResolvers<void>();
  send.mockImplementation(async (_url, _file, { onProgress } = {}) => {
    onProgress?.(0.42);
    await sending.promise;
  });
  await show(
    <>
      <Starter />
      <ImportProgress />
      <ImportReport importId={id("a")} />
    </>,
  );
  await list();
  await settle(() => startImport([new File(["x"], "봄밤.epub")]));
  await progress({ status: "awaiting-upload" });
  expect(document.querySelector("main")?.textContent).toContain("올리는 중 42%");

  actions["imports:cancel"].mockRejectedValue(new Error("비밀"));
  await press("그만두기");
  await settle(() => sending.resolve());
  expect(document.querySelector("main")?.textContent).toContain(
    "다른 탭에서 올리는 중이거나 올리기가 끊겼습니다.",
  );
});

it("제목이 없는 책은 「제목 없음」이라고 적는다", async () => {
  await showReport();
  await report([]);
  await reply("projects:get", { projectId: PROJECT }, { title: "" });
  expect(document.querySelector("h1")?.textContent).toBe("제목 없음");
});

it("실패, 없음, 휴지통, 못 불러옴을 저마다 알린다", async () => {
  await showReport();
  await progress({ status: "failed", finishedAt: 0, error: "vertical-writing" });
  expect(text()).toContain("세로쓰기 책은 가져올 수 없습니다.");
  expect(control("서재로").getAttribute("href")).toBe("/");

  await report([]);
  await reply("projects:get", { projectId: PROJECT }, new ConvexError({ code: "not-found" }));
  expect(text()).toContain("휴지통에 있는 책입니다.");
  expect(control("휴지통 보기").getAttribute("href")).toBe("/trash");

  await reply("imports:get", IMPORT, new ConvexError({ code: "not-found" }));
  expect(text()).toContain("찾을 수 없습니다.");

  await reply("imports:get", IMPORT, new ConvexError({ code: "invalid-arguments" }));
  expect(text()).toContain("찾을 수 없습니다.");

  await reply("imports:get", IMPORT, new Error("비밀"));
  expect(text()).toContain("보고서를 불러오지 못했습니다.");
  expect(text()).not.toContain("비밀");
  const again: ImportView = {
    progress: { status: "done", finishedAt: 0, projectId: PROJECT },
    warnings: [],
    omittedWarnings: 0,
  };
  answers.set(keyOf("imports:get", IMPORT), again);
  answers.set(keyOf("projects:get", { projectId: PROJECT }), { title: "봄밤" });
  await press("다시 시도");
  expect(document.activeElement).toBe(document.querySelector("h1"));
  expect(document.querySelector("h1")?.textContent).toBe("봄밤");
});

it("밀려난 가져오기의 주소는 앞의 것을 보인다", async () => {
  await showReport();
  await progress({ status: "duplicate", finishedAt: 0, duplicateOf: id("first") });
  await reply(
    "imports:get",
    { importId: "first" },
    {
      progress: { status: "parsing" },
      warnings: [],
      omittedWarnings: 0,
    },
  );
  expect(text()).toContain("책을 읽는 중");
});

it("경고를 종류별로 묶고, 줄은 그 챕터의 자리로 간다", async () => {
  await showReport();
  await report([
    { code: "language-unknown", message: "책의 언어를 알 수 없습니다" },
    { code: "toc-unusable", message: "목차를 읽을 수 없습니다" },
    { code: "formatting-removed", message: "서식을 뺐습니다 (3번)", ...at("c1"), location: "3.10" },
    { code: "formatting-removed", message: "서식을 뺐습니다", ...at("c2") },
    { code: "formatting-removed", message: "서식을 뺐습니다 (2번)", ...at("gone") },
    { code: "table-lowered", message: "표를 풀었습니다", ...at("c1") },
    { code: "link-removed", message: "링크를 뺐습니다", ...at("c1") },
    { code: "image-removed", message: "이미지를 뺐습니다", ...at("c1") },
    { code: "chapter-broken", message: "읽을 수 없습니다", ...at("c1") },
    { code: "처음 보는 코드", message: "모르는 일" },
  ]);
  expect(groups()).toEqual([
    "읽을 수 없어 비워 둔 챕터1건",
    "뺀 이미지1건",
    "뺀 링크1건",
    "문단으로 푼 표1건",
    "뺀 글자 서식3건",
    "알 수 없는 책의 언어1건",
    "읽을 수 없는 목차1건",
    "그 밖에 바뀐 것1건",
  ]);

  await press("뺀 글자 서식3건");
  const rows = [...document.querySelectorAll("li")];
  expect(rows.map(({ textContent }) => textContent)).toEqual([
    "1화서식을 뺐습니다 (3번)",
    "제목 없음서식을 뺐습니다",
    "지운 챕터서식을 뺐습니다 (2번)",
  ]);
  const hrefs = rows.map((row) => row.querySelector("a")?.getAttribute("href"));
  expect(hrefs[1]).toBe("/books/p/chapters/c2");
  expect(hrefs[2]).toBeUndefined();
  const target = new URL(hrefs[0] ?? "", "http://x");
  expect(target.pathname).toBe("/books/p/chapters/c1");
  // 테스트의 라우터는 기본 방식으로 적어 따옴표가 붙는다. 앱의 것은 브라우저 테스트가 본다.
  expect(target.searchParams.get("at")).toBe('"3.10"');

  await press("읽을 수 없는 목차1건");
  await press("알 수 없는 책의 언어1건");
  await press("책 정보 열기");
  expect(text()).toContain("책 정보 서랍");
});

it("500건은 50줄씩 보이고 넘친 수를 적는다", async () => {
  await showReport();
  const warning = { code: "image-removed", message: "이미지를 뺐습니다", ...at("c1") };
  await report(
    Array.from({ length: 500 }, () => warning),
    1204,
  );
  expect(document.querySelector("[role=status]")?.textContent).toBe("챕터 2개 · 확인할 것 1,704건");
  expect(text()).toContain("이 밖에 1,204건이 더 있습니다.");
  await press("뺀 이미지500건");
  const rows = () => document.querySelectorAll("li");
  expect(rows()).toHaveLength(50);
  await press("50건 더 보기");
  expect(rows()).toHaveLength(100);
  expect(document.activeElement).toBe(rows()[50]);
  for (let shown = 100; shown < 500; shown += 50) {
    // biome-ignore lint/performance/noAwaitInLoops: 한 번에 50건씩 나온다
    await press("50건 더 보기");
  }
  expect(rows()).toHaveLength(500);
  expect(text()).not.toContain("더 보기");
});
