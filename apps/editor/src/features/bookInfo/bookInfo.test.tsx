// @vitest-environment jsdom
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadError, uploadFile } from "../../lib/upload.js";
import { Notices } from "../../ui/notices.js";
import { colorOfFile } from "../bookColor/readCover.js";
import { BookInfo } from "./index.js";

// jsdom 은 그림을 열지 못한다.
vi.mock("../bookColor/readCover.js", () => ({ colorOfFile: vi.fn() }));

vi.mock("../../lib/upload.js", async (original) => ({
  ...(await original<typeof import("../../lib/upload.js")>()),
  uploadFile: vi.fn(),
}));

const PROJECT = "p1" as Id<"projects">;
const book = (change: Partial<Doc<"projects">> = {}): Doc<"projects"> => ({
  _id: PROJECT,
  _creationTime: 0,
  ownerId: "u1" as Id<"users">,
  title: "봄밤",
  language: "ko",
  metadata: { subjects: [], contributors: [] },
  lifecycle: { state: "active" },
  ...change,
});

/** 서버. 구독의 답은 `answers`, 뮤테이션과 액션은 `on` 이 준다. */
const answers = new Map<string, unknown>();
const on = new Map<string, (args: never) => unknown>();
const calls: { name: string; args: unknown }[] = [];
const listeners = new Set<() => void>();
const call = async (ref: FunctionReference<"action" | "mutation">, args: never) => {
  const name = getFunctionName(ref);
  calls.push({ name, args });
  return await (on.get(name)?.(args) ?? null);
};
const client = {
  watchQuery: (ref: FunctionReference<"query">) => ({
    onUpdate: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    localQueryResult: () => {
      const answer = answers.get(getFunctionName(ref));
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
const onClose = vi.fn();
let path: () => string;

const settle = async (step: () => void = () => undefined) =>
  await Promise.resolve(act(async () => step()));
const reply = async (name: string, answer: unknown) =>
  await settle(() => {
    answers.set(name, answer);
    for (const listener of [...listeners]) {
      listener();
    }
  });

/** 집필 화면처럼 서랍을 스스로 닫고, 서재처럼 부품 하나로 다른 책을 연다. */
function Screen() {
  const [open, setOpen] = useState(true);
  const [projectId, setProjectId] = useState(PROJECT);
  return (
    <ConvexProvider client={client}>
      <h1>원고</h1>
      <button onClick={() => setOpen(true)} type="button">
        다시 열기
      </button>
      <button onClick={() => setOpen(false)} type="button">
        챕터 옮기기
      </button>
      <button onClick={() => setProjectId("p2" as Id<"projects">)} type="button">
        다른 책
      </button>
      <BookInfo
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        open={open}
        projectId={projectId}
      />
      <Notices />
    </ConvexProvider>
  );
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  // jsdom 에 없다.
  Element.prototype.checkVisibility = function isShown() {
    return this.isConnected;
  };
  vi.mocked(uploadFile).mockReset().mockResolvedValue();
  vi.mocked(colorOfFile).mockReset().mockResolvedValue("teal");
  answers.clear();
  on.clear();
  calls.length = 0;
  onClose.mockClear();
  document.body.innerHTML = "<div></div>";
  const router = createRouter({
    routeTree: createRootRoute({ component: Screen, notFoundComponent: Screen }),
    history: createMemoryHistory({ initialEntries: ["/books/p1"] }),
  });
  path = () => router.state.location.pathname;
  root = createRoot(document.querySelector("div") as Element);
  await settle(() => root.render(<RouterProvider router={router as never} />));
});

afterEach(async () => {
  await settle(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const load = async (project = book(), importId: string | null = null) => {
  await reply("imports:ofProject", importId);
  await reply("projects:get", project);
};
const drawer = () => document.querySelector("[data-window]");
const text = () => document.body.textContent;
const alerts = () => [...document.querySelectorAll("[role=alert]")].map((one) => one.textContent);
const named = (selector: string, name: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(
    ({ ariaLabel, textContent }) => (ariaLabel ?? textContent) === name,
  );
const press = async (name: string) => {
  const target = named("button, a", name);
  if (target === undefined) {
    throw new Error(`「${name}」 이 없다`);
  }
  await settle(() => target.click());
};
const field = (label: string): HTMLInputElement => {
  const id = named("label", label)?.getAttribute("for");
  const found = id && document.querySelector<HTMLInputElement>(`#${CSS.escape(id)}`);
  if (!found) {
    throw new Error(`「${label}」 칸이 없다`);
  }
  return found;
};
/** React 가 듣도록 원래의 setter 로 적는다. */
const write = async (label: string, value: string) =>
  await settle(() => {
    const target = field(label);
    const { prototype } =
      target instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
const enter = async (label: string, more: KeyboardEventInit = {}) =>
  await settle(() =>
    field(label).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }),
    ),
  );
const saved = () => calls.filter(({ name }) => name === "projects:save").map(({ args }) => args);
const png = (size = 10, type = "image/png") =>
  Object.defineProperty(new File(["x"], "표지.png", { type }), "size", { value: size });
/** jsdom 에는 `DataTransfer` 가 없다. */
const drop = async (file: File) =>
  await settle(() =>
    document.body.dispatchEvent(
      Object.assign(new Event("drop", { bubbles: true, cancelable: true }), {
        dataTransfer: { types: ["Files"], files: [file] },
      }),
    ),
  );

it("책을 받는 동안에는 200ms 뒤에 회색 판을 보이고 저장할 수 없다", async () => {
  const busy = () => drawer()?.querySelector("[aria-busy=true]");
  expect(busy()?.childElementCount).toBe(0);
  await settle(() => vi.advanceTimersByTime(200));
  expect(busy()?.textContent).toBe("책 정보를 불러오는 중");
  expect((named("button", "저장") as HTMLButtonElement).disabled).toBe(true);
  await load();
  expect(busy()).toBeNull();
  expect(field("제목").value).toBe("봄밤");
});

it("불러오지 못하면 서랍 안에서 알리고 다시 할 수 있다", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  await reply("imports:ofProject", null);
  await reply("projects:get", new Error("비밀"));
  expect(alerts()).toEqual(["책 정보를 불러오지 못했습니다. 책은 서버에 그대로 있습니다."]);
  answers.set("projects:get", book());
  await press("다시 시도");
  expect(field("제목").value).toBe("봄밤");
  expect(text()).toContain("원고");
});

it("지운 책이면 다시 시도하지 않고 없다고 알린다", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  await reply("projects:get", new ConvexError({ code: "not-found" }));
  expect(alerts()).toEqual(["찾을 수 없습니다. 지웠거나 볼 수 없는 책입니다."]);
  expect(named("button", "다시 시도")).toBeUndefined();
});

it("저장하면 고친 값을 보내고 닫는다", async () => {
  await load();
  await write("저자", "한지우");
  await write("소개", "봄 이야기");
  await press("저장");
  expect(saved()).toEqual([
    {
      projectId: PROJECT,
      title: "봄밤",
      language: "ko",
      metadata: { author: "한지우", description: "봄 이야기", subjects: [], contributors: [] },
    },
  ]);
  await settle(() => vi.advanceTimersByTime(1000));
  expect(drawer()).toBeNull();
  expect(text()).toContain("책 정보를 저장했습니다.");
});

it("저장이 거절되면 까닭을 보이고 적은 글을 남긴다", async () => {
  await load();
  on.set("projects:save", () => Promise.reject(new Error("비밀")));
  await write("저자", "한지우");
  await press("저장");
  expect(alerts()).toEqual(["문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요."]);
  expect(field("저자").value).toBe("한지우");
});

it("틀린 칸이 있으면 보내지 않고 칸 아래에 이유를 적고 첫 틀린 칸으로 간다", async () => {
  await load();
  await write("출판사", "가".repeat(501));
  await write("ISBN", "9".repeat(51));
  expect(document.querySelector("[aria-invalid=true]")).toBeNull();
  await press("저장");
  expect(saved()).toEqual([]);
  expect(document.activeElement).toBe(field("출판사"));
  const described = field("출판사").getAttribute("aria-describedby")?.split(" ") ?? [];
  expect(
    described.map((id) => document.querySelector(`#${CSS.escape(id)}`)?.textContent),
  ).toContain("출판사가 너무 깁니다.");
  await write("출판사", "푸른문");
  expect(field("출판사").getAttribute("aria-invalid")).not.toBe("true");
  expect(text()).toContain("ISBN이 너무 깁니다.");
});

it("Enter 로 주제를 더하고 이어서 쓴다. 조합 중의 Enter 는 넘긴다", async () => {
  await load();
  await settle(() => field("더할 주제").focus());
  await write("더할 주제", "판타지");
  await enter("더할 주제", { isComposing: true });
  expect(named("button", "판타지 빼기")).toBeUndefined();
  await enter("더할 주제");
  expect(field("더할 주제").value).toBe("");
  expect(document.activeElement).toBe(field("더할 주제"));
  await press("판타지 빼기");
  expect(named("button", "판타지 빼기")).toBeUndefined();
  expect(document.activeElement).toBe(field("더할 주제"));
});

it("주제 40개와 기여자 40명이 차면 더하는 칸 대신 상한을 알리고, 빼면 다시 나온다", async () => {
  const subjects = Array.from({ length: 39 }, (_, index) => `주제 ${index}`);
  const contributors = Array.from({ length: 40 }, (_, index) => ({
    name: `사람 ${index}`,
    role: "aut",
  }));
  await load(book({ metadata: { subjects, contributors } }));
  const full = () => text().split("40개까지 넣을 수 있습니다").length - 1;
  expect(full()).toBe(1);
  await write("더할 주제", "마지막");
  await enter("더할 주제");
  expect(full()).toBe(2);
  expect(document.activeElement?.textContent).toBe("40개까지 넣을 수 있습니다");
  await press("사람 0 빼기");
  expect(document.activeElement).toBe(field("더할 기여자의 이름"));
});

it("고치는 동안 다른 곳에서 바뀌면 알리고, 새로 불러오면 새 값이 보인다", async () => {
  await load();
  await write("저자", "내가 쓴 저자");
  await reply("projects:get", book({ title: "여름밤" }));
  expect(text()).toContain("다른 곳에서 책 정보가 바뀌었습니다.");
  expect(field("제목").value).toBe("봄밤");
  await press("새로 불러오기");
  expect(field("제목").value).toBe("여름밤");
  expect(field("저자").value).toBe("");
  expect(text()).not.toContain("다른 곳에서");
});

it("내 저장과 표지의 변화는 다른 곳의 것으로 여기지 않는다", async () => {
  await load();
  await reply("projects:get", book({ coverAssetId: "a1" as Id<"assets"> }));
  expect(text()).not.toContain("다른 곳에서");
  const { promise, resolve } = Promise.withResolvers<null>();
  on.set("projects:save", () => promise);
  await write("저자", "한지우");
  await press("저장");
  expect(field("저자").closest("fieldset")?.disabled).toBe(true);
  const metadata = { author: "한지우", subjects: [], contributors: [] };
  await reply("projects:get", book({ metadata }));
  expect(text()).not.toContain("다른 곳에서");
  await settle(() => resolve(null));
});

it("고치다 닫으면 묻고, 버린 뒤 바로 다시 열면 서버의 값이다", async () => {
  await load();
  await press("그만두기");
  await press("다시 열기");
  await write("저자", "버릴 글");
  await press("그만두기");
  expect(text()).toContain("저장하지 않은 내용이 있습니다.");
  await press("버리기");
  await press("다시 열기");
  expect(field("저자").value).toBe("");
});

it("가져온 책에만 보고서와 목차의 안내가 있다", async () => {
  await load();
  expect(named("a", "가져오기 보고서")).toBeUndefined();
  expect(text()).not.toContain("원래 책의 목차");
  await reply("imports:ofProject", "i1");
  expect(named("a", "가져오기 보고서")?.getAttribute("href")).toBe("/imports/i1");
  expect(text()).toContain("이 책은 원래 책의 목차를 씁니다.");
});

it("고치다 보고서로 가면 먼저 묻는다", async () => {
  await load(book(), "i1");
  await write("저자", "한지우");
  await press("가져오기 보고서");
  expect(path()).toBe("/books/p1");
  await press("버리기");
  expect(path()).toBe("/imports/i1");
});

it("휴지통으로 옮기면 서재로 가고 되돌릴 수 있다", async () => {
  await load();
  await press("휴지통으로 옮기기");
  expect(path()).toBe("/");
  expect(text()).toContain("『봄밤』");
  await press("되돌리기");
  expect(calls.map(({ name }) => name)).toEqual(["trash:move", "trash:restore"]);
});

it("휴지통으로 옮기지 못하면 그 자리에 까닭을 남긴다", async () => {
  await load();
  on.set("trash:move", () => Promise.reject(new Error("비밀")));
  await press("휴지통으로 옮기기");
  expect(path()).toBe("/books/p1");
  expect(alerts()).toEqual(["문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요."]);
});

it("표지를 놓으면 올리는 동안 진행을 보이고 바로 책에 붙인다", async () => {
  await load();
  on.set("assets:requestUploads", () => [{ fileId: "f1", uploadUrl: "https://blob.example" }]);
  on.set("assets:register", () => [{ assetId: "a1" }]);
  const { promise, resolve } = Promise.withResolvers<void>();
  vi.mocked(uploadFile).mockImplementation(async (_url, _file, options) => {
    options?.onProgress?.(0.42);
    await promise;
  });
  await drop(png());
  const progress = () => document.querySelector("[role=progressbar]");
  expect(progress()?.getAttribute("aria-valuenow")).toBe("0.42");
  expect(progress()?.getAttribute("aria-label")).toBe("표지를 올리는 중");
  await settle(() => resolve());
  expect(progress()).toBeNull();
  expect(saved()).toEqual([{ projectId: PROJECT, coverAssetId: "a1", coverColor: "teal" }]);
  expect(text()).toContain("표지를 올렸습니다.");
});

it("색을 읽지 못한 표지도 올린다", async () => {
  await load();
  on.set("assets:requestUploads", () => [{ fileId: "f1", uploadUrl: "https://blob.example" }]);
  on.set("assets:register", () => [{ assetId: "a1" }]);
  vi.mocked(colorOfFile).mockResolvedValue(null);
  await drop(png());
  expect(saved()).toEqual([{ projectId: PROJECT, coverAssetId: "a1" }]);
});

it("쓸 수 없는 파일은 올리지 않고 이유를 보인다", async () => {
  await load();
  await drop(png(10, "image/gif"));
  expect(alerts()[0]).toMatch(/^쓸 수 없는 형식입니다\./u);
  await drop(png(11_000_000));
  expect(alerts()[0]).toMatch(/^파일이 너무 큽니다\./u);
  expect(named("button", "다시 시도")).toBeUndefined();
  expect(calls).toEqual([]);
});

it("형식을 속인 파일은 다시 할 수 없고, 끊겨 못 올린 파일은 다시 할 수 있다", async () => {
  await load();
  on.set("assets:requestUploads", () => [{ fileId: "f1", uploadUrl: "https://blob.example" }]);
  on.set("assets:register", () => [{ error: "file-type-mismatch" }]);
  await drop(png());
  expect(alerts()[0]).toMatch(/^파일 이름과 내용의 형식이 다릅니다\./u);
  expect(named("button", "다시 시도")).toBeUndefined();

  vi.mocked(uploadFile).mockRejectedValueOnce(new UploadError("offline"));
  on.set("assets:register", () => [{ error: "file-not-uploaded" }]);
  await drop(png());
  expect(alerts()[0]).toMatch(/^파일이 다 올라가지 않았습니다\./u);
  on.set("assets:register", () => [{ assetId: "a1" }]);
  await press("다시 시도");
  expect(alerts()).toEqual([]);
  expect(saved()).toEqual([{ projectId: PROJECT, coverAssetId: "a1", coverColor: "teal" }]);
});

it("표지를 올리다 서버의 쓰기 한도에 걸리면 쉬었다가 다시 부른다", async () => {
  await load();
  const failOnce = (name: string, answer: unknown) => {
    let count = 0;
    on.set(name, () => {
      count += 1;
      return count === 1 ? Promise.reject(new Error("Server Error")) : answer;
    });
  };
  failOnce("assets:requestUploads", [{ fileId: "f1", uploadUrl: "https://blob.example" }]);
  failOnce("assets:register", [{ assetId: "a1" }]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await drop(png());
  await settle(() => vi.advanceTimersByTime(1000));
  await settle(() => vi.advanceTimersByTime(1000));
  expect(alerts()).toEqual([]);
  expect(saved()).toEqual([{ projectId: PROJECT, coverAssetId: "a1", coverColor: "teal" }]);
});

it("표지를 빼면 바로 저장한다", async () => {
  on.set("assets:getUrls", () => ["https://blob.example/a1"]);
  await load(book({ coverAssetId: "a1" as Id<"assets"> }));
  expect(document.querySelector("img")?.src).toBe("https://blob.example/a1");
  await press("표지 빼기");
  expect(saved()).toEqual([{ projectId: PROJECT, coverAssetId: null }]);
  expect(text()).toContain("표지를 뺐습니다.");
});

/** 답을 미뤄 둔 저장을 보낸다. */
async function saveSlowly() {
  await load();
  const answer = Promise.withResolvers<null>();
  on.set("projects:save", () => answer.promise);
  await write("저자", "한지우");
  await press("저장");
  return answer;
}

it("저장하는 동안에는 묻지 않고 닫히고, 저장이 끝나도 그사이에 연 창을 닫지 않는다", async () => {
  const { resolve } = await saveSlowly();
  await press("그만두기");
  expect(text()).not.toContain("저장하지 않은 내용이 있습니다.");
  expect(onClose).toHaveBeenCalledOnce();
  await settle(() => resolve(null));
  expect(text()).toContain("책 정보를 저장했습니다.");
  expect(onClose).toHaveBeenCalledOnce();
  await press("다시 열기");
  expect(field("저자").value).toBe("");
});

it("부모가 닫은 뒤 다시 열어도 저장이 이어지고, 그동안 새로 적지 못한다", async () => {
  const { resolve } = await saveSlowly();
  await press("챕터 옮기기");
  await press("다시 열기");
  expect(field("저자").value).toBe("한지우");
  expect(field("저자").closest("fieldset")?.disabled).toBe(true);
  await settle(() => resolve(null));
  expect(onClose).toHaveBeenCalledOnce();
});

it("닫힌 동안 저장이 실패하면 알리고, 다시 열면 적은 글과 까닭이 있다", async () => {
  const { reject } = await saveSlowly();
  await press("그만두기");
  await settle(() => reject(new Error("비밀")));
  expect(text()).toContain("책 정보를 저장하지 못했습니다.");
  await press("다시 열기");
  expect(field("저자").value).toBe("한지우");
  expect(alerts()).toEqual(["문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요."]);
});

it("다른 책을 열면 앞 책에서 고치던 글이 없다", async () => {
  await load();
  await write("저자", "한지우");
  await press("다른 책");
  expect(field("저자").value).toBe("");
});

it("서랍을 연 버튼에 초점이 남은 사이에 받아도 첫 칸으로 초점이 간다", async () => {
  await settle(() => named("button", "다시 열기")?.focus());
  expect(document.activeElement).toBe(named("button", "다시 열기"));
  await load();
  expect(document.activeElement).toBe(field("제목"));
});

it("늦게 받아도 첫 칸으로 초점이 가고, 작가가 버튼으로 옮겼으면 그대로 둔다", async () => {
  await settle(() => vi.advanceTimersByTime(300));
  await load();
  expect(document.activeElement).toBe(field("제목"));
  await press("다른 책");
  answers.clear();
  await press("챕터 옮기기");
  await press("다시 열기");
  await settle(() => named("button", "그만두기")?.focus());
  await load();
  expect(document.activeElement).toBe(named("button", "그만두기"));
});

it("표지의 주소를 받지 못하면 알리고 다시 받는다. 죽은 주소도 새로 받는다", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 0 });
  on.set("assets:getUrls", () => Promise.reject(new Error("비밀")));
  await load(book({ coverAssetId: "a1" as Id<"assets"> }));
  expect(alerts()).toEqual(["지금 표지를 불러오지 못했습니다. 표지는 책에 그대로 있습니다."]);
  on.set("assets:getUrls", () => ["https://blob.example/old"]);
  await press("표지 다시 불러오기");
  expect(alerts()).toEqual([]);
  const image = () => document.querySelector("img");
  expect(image()?.src).toBe("https://blob.example/old");

  vi.setSystemTime(15 * 60 * 1000);
  on.set("assets:getUrls", () => ["https://blob.example/new"]);
  await settle(() => image()?.dispatchEvent(new Event("error")));
  expect(image()?.src).toBe("https://blob.example/new");
});

it("본 표지 실패는 닫으면 치우고, 닫힌 동안 난 실패는 알리고 남긴다", async () => {
  await load();
  await drop(png(10, "image/gif"));
  await press("그만두기");
  await press("다시 열기");
  expect(alerts()).toEqual([]);

  const { promise, reject } = Promise.withResolvers<never>();
  on.set("assets:requestUploads", () => promise);
  await drop(png());
  await press("그만두기");
  on.set("assets:requestUploads", () => Promise.reject(new Error("비밀")));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await settle(() => reject(new Error("비밀")));
  await settle(() => vi.advanceTimersByTime(1000));
  await settle(() => vi.advanceTimersByTime(2000));
  expect(text()).toContain("표지를 올리지 못했습니다.");
  await press("다시 열기");
  expect(alerts()).toEqual(["문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요."]);
});
