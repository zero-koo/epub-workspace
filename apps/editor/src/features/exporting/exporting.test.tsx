// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookSession, UnsavedChapter } from "../../contracts.js";
import { close, control, FakeConvex, press, settle, show, text } from "../../lib/testing.js";
import { Notices } from "../../ui/notices.js";
import type { ExportRow } from "./exportRow.js";
import { Exporting } from "./index.js";
import { ExportingMark } from "./mark.js";

const projectId = "p" as Id<"projects">;
const chapterId = (id: string) => id as Id<"chapters">;
const EMPTY = "아직 내보낸 파일이 없습니다.";
const UNKNOWN = "문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요.";

const row = (id: string, progress: ExportRow["progress"]): ExportRow => ({
  exportId: id as Id<"exports">,
  startedAt: 0,
  options: { includeDrafts: false, validate: true },
  progress,
});
type Validation = Extract<ExportRow["progress"], { status: "done" }>["validation"];
const done = (validation: Partial<Validation> = {}, hasFile = true) =>
  ({
    status: "done",
    finishedAt: Date.now(),
    hasFile,
    validation: { status: "pass", errors: 0, warnings: 0, ...validation },
  }) as const;
const failed = (error: string) => ({ status: "failed", finishedAt: Date.now(), error }) as const;
const pending = { status: "pending" } as const;

const chapter = (id: string, title: string, isDraft = false) => ({ _id: id, title, isDraft });

let convex: FakeConvex;
let unsaved: UnsavedChapter[];
let onClose: ReturnType<typeof vi.fn<() => void>>;
let openBookInfo: ReturnType<typeof vi.fn<() => void>>;
let openExport: ReturnType<typeof vi.fn<() => void>>;
let flushAll: BookSession["flushAll"];

function Screen() {
  const [open, setOpen] = useState(true);
  const [isBehind, setIsBehind] = useState(false);
  const book = {
    ...{ projectId, openBookInfo, openExport },
    flushAll: () => flushAll(),
  } as unknown as BookSession;
  return (
    <>
      <button onClick={() => setOpen(!open)} type="button">
        여닫기
      </button>
      <ExportingMark projectId={projectId} />
      <button onClick={() => setIsBehind(!isBehind)} type="button">
        다른 창
      </button>
      <Exporting book={book} isBehind={isBehind} onClose={onClose} open={open} />
      <Notices />
    </>
  );
}

beforeEach(() => {
  unsaved = [];
  flushAll = async () => await Promise.resolve({ unsaved });
  onClose = vi.fn<() => void>();
  openBookInfo = vi.fn<() => void>();
  openExport = vi.fn<() => void>();
  convex = new FakeConvex({
    "projects:get": { title: "봄/밤", language: "ko" },
    "chapters:list": [chapter("a", "1화"), chapter("b", "")],
    "exports:list": [],
  });
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const begun = () => convex.calls.filter(({ name }) => name === "exports:begin");

describe("지난 파일", () => {
  it("없으면 없다고 적는다", async () => {
    await show(convex, <Screen />);
    expect(text()).toContain(EMPTY);
  });

  it("불러오는 동안 200ms 뒤에 회색 판을 보인다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    convex = new FakeConvex();
    await show(convex, <Screen />);
    expect(text()).not.toContain("지난 파일을 불러오는 중");
    await settle(() => vi.advanceTimersByTime(200));
    expect(text()).toContain("지난 파일을 불러오는 중");
    expect(text()).not.toContain(EMPTY);
  });

  it("불러오지 못하면 알리고, 위 막대의 점과 함께 구독해도 「다시 시도」가 듣는다", async () => {
    await convex.reply({ "exports:list": new Error("서버의 글") });
    await show(convex, <Screen />);
    convex.server["exports:list"] = [];
    expect(text()).toContain("지난 파일을 불러오지 못했습니다. 만든 파일은 그대로 있습니다.");
    expect(text()).not.toContain("서버의 글");
    await press("다시 시도");
    expect(text()).toContain(EMPTY);
  });

  it("로그인이 풀리면 마지막에 본 것을 그대로 둔다", async () => {
    await convex.reply({ "exports:list": [row("1", done())] });
    await show(convex, <Screen />);
    await convex.reply({ "exports:list": new ConvexError({ code: "unauthenticated" }) });
    expect(text()).toContain("표준 검사 통과");
  });

  it("끝난 것과 실패한 것을 받은 대로 모두 보이고, 지워진 파일에는 내려받기가 없다", async () => {
    const rows = Array.from({ length: 20 }, (_, index) =>
      row(String(index), index % 2 === 0 ? done({}, index < 10) : failed("worker-failed")),
    );
    await convex.reply({ "exports:list": rows });
    await show(convex, <Screen />);
    const items = [...document.querySelectorAll("li")];
    expect(items).toHaveLength(20);
    expect(items[0]?.querySelector("button")?.textContent).toBe("내려받기");
    expect(items[1]?.textContent).toContain("내보내지 못했습니다. 잠시 뒤에 다시 시도해 주세요.");
    expect(items[1]?.querySelector("button")).toBeNull();
    expect(items[18]?.textContent).toContain("파일은 최근 5개까지 남습니다");
    expect(items[18]?.querySelector("button")).toBeNull();
  });
});

describe("창을 닫은 사이 끝나면", () => {
  const News = "책을 다 만들었습니다.";
  const run = async (progress: ExportRow["progress"]) =>
    await convex.reply({ "exports:list": [row("1", progress)] });

  it("알리고, 「열기」가 창을 연다", async () => {
    await run(pending);
    await show(convex, <Screen />);
    await press("여닫기");
    await run(done());
    expect(text()).toContain(News);
    await press("열기");
    expect(openExport).toHaveBeenCalledOnce();
  });

  it("보고 있었거나 실패했거나 전에 끝난 것이면 알리지 않는다", async () => {
    await run(done());
    await show(convex, <Screen />);
    await run(pending);
    await run(done());
    expect(text()).not.toContain(News);
    await press("여닫기");
    await run(pending);
    await run(failed("worker-failed"));
    expect(text()).not.toContain(News);
  });

  it("다른 창이 떠 있으면 닫힐 때까지 미루고 한 번만 알린다", async () => {
    await run(pending);
    await show(convex, <Screen />);
    await press("여닫기");
    await press("다른 창");
    await run(done());
    expect(text()).not.toContain(News);
    await press("다른 창");
    expect(text()).toContain(News);
    await press("다른 창");
    await press("다른 창");
    await vi.waitFor(() => expect(text()).not.toContain(News));
  });

  it("창을 열면 알림을 거둔다", async () => {
    await run(pending);
    await show(convex, <Screen />);
    await press("여닫기");
    await run(done());
    await press("여닫기");
    await vi.waitFor(() => expect(text()).not.toContain(News));
  });
});

describe("검사 결과", () => {
  it.each<[Partial<Validation>, string]>([
    [{ status: "pass" }, "표준 검사 통과"],
    [{ status: "pass", warnings: 3 }, "표준 검사 통과 · 참고할 것 3건"],
    [{ status: "fail", errors: 1200 }, "표준에 어긋난 곳 1,200건"],
    [{ status: "failed-to-run" }, "표준 검사를 하지 못함"],
    [{ status: "skipped-by-user" }, "표준 검사 안 함"],
    [{ status: "skipped-rate-limited" }, "오늘 검사 횟수를 다 써서 검사하지 않음"],
  ])("%j", async (validation, result) => {
    await convex.reply({ "exports:list": [row("1", done(validation))] });
    await show(convex, <Screen />);
    expect([...document.querySelectorAll("li p")].map((p) => p.textContent)).toContain(result);
  });

  it("통과했어도 참고할 것이 있으면 펼칠 수 있고, 줄마다 시각이 있다", async () => {
    await convex.reply({ "exports:list": [row("1", done({ warnings: 1 }))] });
    await show(convex, <Screen />);
    expect(control("button", "자세히").getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("li")?.textContent).toMatch(/^\d{2}:\d{2}내려받기/u);
  });

  it("어긋난 곳을 펼치면 epubcheck 의 글을 그대로 보이고, 책을 쓸 수 있는지 알린다", async () => {
    const issue = { severity: "error", code: "RSC-005", message: "element missing" };
    const detail = row("1", {
      ...done(),
      validation: {
        status: "fail",
        issues: [{ ...issue, path: "EPUB/c1.xhtml", line: 7 }, issue],
        omittedIssues: 4,
      },
    } as never);
    await convex.reply({
      "exports:list": [row("0", done()), row("1", done({ status: "fail", errors: 2 }))],
      "exports:get": ({ exportId }: ExportRow) => (exportId === "1" ? detail : undefined),
    });
    await show(convex, <Screen />);
    expect(text()).toContain("책은 받을 수 있지만 일부 앱에서 열리지 않을 수 있습니다.");
    expect(text()).not.toContain("RSC-005");
    await press("자세히");
    expect(document.querySelectorAll("[aria-label='문제 목록'] li")).toHaveLength(2);
    expect(document.querySelector("[lang=en]")?.textContent).toBe("element missing");
    expect(text()).toContain("EPUB/c1.xhtml:7");
    expect(text()).toContain("이 밖에 4건이 더 있습니다.");
    await press("접기");
    expect(text()).not.toContain("RSC-005");
  });
});

describe("내보내기", () => {
  it("먼저 저장하고 고른 대로 시작한다", async () => {
    const order: string[] = [];
    flushAll = async () => {
      order.push("flush");
      return await Promise.resolve({ unsaved: [] });
    };
    convex.handlers["exports:begin"] = async () => {
      order.push("begin");
      return await Promise.resolve("1");
    };
    await convex.reply({ "chapters:list": [chapter("a", "1화"), chapter("b", "2화", true)] });
    await show(convex, <Screen />);
    expect(text()).toContain("초안 1개는 책에 들어가지 않습니다.");
    await press("내보내기");
    expect(begun()[0]?.args).toEqual({
      projectId,
      options: { includeDrafts: false, validate: true },
    });
    for (const toggle of document.querySelectorAll<HTMLElement>("[role=switch]")) {
      // biome-ignore lint/performance/noAwaitInLoops: 스위치를 차례로 누른다
      await settle(() => toggle.click());
    }
    await press("내보내기");
    expect(begun()[1]?.args).toEqual({
      projectId,
      options: { includeDrafts: true, validate: false },
    });
    expect(order).toEqual(["flush", "begin", "flush", "begin"]);
  });

  it("초안이 없으면 초안 스위치가 없다", async () => {
    await show(convex, <Screen />);
    expect(document.querySelectorAll("[role=switch]")).toHaveLength(1);
  });

  it("저장하지 못하면 내보내지 않고 그 챕터의 링크를 보인다", async () => {
    unsaved = [
      { chapterId: chapterId("a"), reason: "stale" },
      { chapterId: chapterId("b"), reason: "offline" },
    ];
    await show(convex, <Screen />);
    await press("내보내기");
    expect(begun()).toEqual([]);
    expect(text()).toContain("저장하지 못한 챕터가 있어 내보낼 수 없습니다.");
    expect(control("a", "1화").getAttribute("href")).toBe("/books/p/chapters/a");
    expect(control("a", "제목 없음").getAttribute("href")).toBe("/books/p/chapters/b");
    await press("1화");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("다시 누른 것이 막히면 앞의 결과를 방금 만든 것처럼 보이지 않는다", async () => {
    await convex.reply({ "exports:list": [row("1", pending)] });
    await show(convex, <Screen />);
    await convex.reply({ "exports:list": [row("1", done())] });
    expect(text()).toContain("다 만들었습니다.");
    unsaved = [{ chapterId: chapterId("a"), reason: "offline" }];
    await press("내보내기");
    expect(text()).toContain("저장하지 못한 챕터가 있어 내보낼 수 없습니다.");
    expect(text()).not.toContain("다 만들었습니다.");
    expect(document.querySelectorAll("li button")).toHaveLength(1);
  });

  it("이미 지운 챕터의 저장하지 못한 글은 막지 않는다", async () => {
    unsaved = [{ chapterId: chapterId("gone"), reason: "rejected" }];
    await show(convex, <Screen />);
    await press("내보내기");
    expect(begun()).toHaveLength(1);
  });

  it.each([
    [new ConvexError({ code: "no-chapters" }), "책에 넣을 챕터가 없습니다."],
    [new Error("서버의 글"), UNKNOWN],
  ])("시작하지 못하면 이유를 남긴다", async (error, message) => {
    convex.handlers["exports:begin"] = async () => await Promise.reject(error);
    await show(convex, <Screen />);
    await press("내보내기");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(message);
    expect(text()).not.toContain("책 정보 열기");
  });

  it.each(["missing-title", "missing-language"])("%s 는 책 정보로 보낸다", async (code) => {
    convex.handlers["exports:begin"] = async () => await Promise.reject(new ConvexError({ code }));
    await show(convex, <Screen />);
    await press("내보내기");
    await press("책 정보 열기");
    expect(openBookInfo).toHaveBeenCalledOnce();
    // 고치고 돌아오면 옛 이유가 없다.
    expect(document.querySelector("[role=alert]")).toBeNull();
  });
});

describe("진행", () => {
  it("단계마다 다른 글을 보이고, 끝나면 결과와 내려받기를 보인다", async () => {
    await show(convex, <Screen />);
    for (const [status, message] of [
      ["pending", "차례를 기다리는 중"],
      ["packaging", "책을 만드는 중"],
      ["validating", "표준에 맞는지 확인하는 중"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: 단계는 차례로 온다
      await convex.reply({ "exports:list": [row("1", { status })] });
      expect(document.querySelector("[role=status]")?.textContent).toBe(message);
    }
    await convex.reply({ "exports:list": [row("1", done())] });
    expect(document.querySelector("[role=status]")?.textContent).toBe("다 만들었습니다.");
    // 진행 자리의 것을 지난 파일에 또 적지 않는다.
    expect(document.querySelectorAll("li")).toHaveLength(0);
    expect(control("button", "내려받기")).toBeDefined();
  });

  it("실패한 이유가 진행 자리에 남는다", async () => {
    await convex.reply({ "exports:list": [row("1", pending)] });
    await show(convex, <Screen />);
    await convex.reply({ "exports:list": [row("1", failed("invalid-language"))] });
    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "책의 언어가 올바르지 않습니다.",
    );
    expect(control("button", "책 정보 열기")).toBeDefined();
  });

  it.each([
    ["missing-title", "책 제목이 없습니다."],
    ["missing-language", "책의 언어가 없습니다."],
    ["no-chapters", "책에 넣을 챕터가 없습니다. 초안을 포함하거나 초안 표시를 지워 주세요."],
    [
      "file-quota-exceeded",
      "저장 공간 5 GB를 다 썼습니다. 쓰지 않는 책을 휴지통에서 영구 삭제하면 공간이 생깁니다.",
    ],
    ...["missing-chapter", "missing-image", "missing-cover", "asset-unavailable"].map((code) => [
      code,
      "내보내는 동안 책이 바뀌었습니다. 다시 내보내 주세요.",
    ]),
    ["unsupported-asset", "책에 쓸 수 없는 이미지가 있습니다."],
    ["project-trashed", "책이 휴지통으로 옮겨져 멈췄습니다."],
    ...["deadline-exceeded", "worker-unreachable", "worker-never-claimed", "worker-failed"].map(
      (code) => [code, "내보내지 못했습니다. 잠시 뒤에 다시 시도해 주세요."],
    ),
    ["worker-not-configured", "지금은 내보낼 수 없습니다."],
  ] as [string, string][])("%s 로 실패하면 §16.3 의 문구가 나온다", async (code, message) => {
    await convex.reply({ "exports:list": [row("1", failed(code))] });
    await show(convex, <Screen />);
    expect(document.querySelector("li")?.textContent).toContain(message);
  });

  it("닫은 사이에 끝나도 다시 열면 결과가 진행 자리에 있다", async () => {
    await convex.reply({ "exports:list": [row("1", pending)] });
    await show(convex, <Screen />);
    await press("여닫기");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await convex.reply({ "exports:list": [row("1", done())] });
    await press("여닫기");
    expect(text()).toContain("다 만들었습니다.");
  });

  it("밀려나면 새 내보내기를 따라간다. 이미 끝났어도 그렇다", async () => {
    await convex.reply({ "exports:list": [row("1", pending), row("0", done())] });
    await show(convex, <Screen />);
    await convex.reply({ "exports:list": [row("2", { status: "packaging" }), row("0", done())] });
    expect(text()).toContain("책을 만드는 중");
    await convex.reply({ "exports:list": [row("3", done()), row("0", done())] });
    expect(text()).toContain("다 만들었습니다.");
    expect(document.querySelectorAll("li")).toHaveLength(1);
  });
});

it("점은 내보내는 동안에만 있고 읽는 이름이 있다", async () => {
  await show(convex, <ExportingMark projectId={projectId} />);
  expect(text()).toBe("");
  await convex.reply({ "exports:list": [row("1", pending)] });
  expect(text()).toBe("내보내는 중");
  await convex.reply({ "exports:list": [row("1", done())] });
  expect(text()).toBe("");
});

describe("내려받기", () => {
  const UrlOfFile = "https://blob.example/files/x.epub";
  let clicked: { href: string; download: string; target: string }[];

  beforeEach(async () => {
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function record(
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download, target: this.target });
    });
    URL.createObjectURL = () => "blob:file";
    URL.revokeObjectURL = vi.fn();
    convex.handlers["exports:getDownloadUrl"] = async () => await Promise.resolve(UrlOfFile);
    await convex.reply({ "exports:list": [row("1", done()), row("0", done())] });
  });

  const respond = (body: BodyInit, init?: ResponseInit) =>
    vi.stubGlobal("fetch", async () => await Promise.resolve(new Response(body, init)));

  it("받는 동안 얼마나 받았는지 보이고, 책 제목으로 저장한다", async () => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        stream = controller;
      },
    });
    respond(body, { headers: { "content-length": "50" } });
    await show(convex, <Screen />);
    await press("내려받기");
    expect(text()).toContain("내려받는 중");
    await settle(() => stream?.enqueue(new Uint8Array(21)));
    await vi.waitFor(() => expect(text()).toContain("내려받는 중 42%"));
    // 한 번에 하나만 받는다.
    expect((control("button", "내려받기") as HTMLButtonElement).disabled).toBe(true);
    await settle(() => {
      stream?.enqueue(new Uint8Array(29));
      stream?.close();
    });
    await vi.waitFor(() => expect(clicked).toHaveLength(1));
    expect(clicked).toEqual([{ href: "blob:file", download: "봄밤.epub", target: "" }]);
    await settle();
    expect(text()).not.toContain("내려받는 중");
    expect(text()).toContain("파일을 내려받았습니다.");
  });

  it("누른 줄의 파일을 받는다", async () => {
    respond("epub");
    await show(convex, <Screen />);
    await settle(() => document.querySelectorAll<HTMLElement>("li button")[1]?.click());
    await vi.waitFor(() => expect(clicked).toHaveLength(1));
    expect(convex.calls).toEqual([{ name: "exports:getDownloadUrl", args: { exportId: "0" } }]);
  });

  it.each([
    ["답이 거절일 때", () => respond("no", { status: 403 })],
    [
      "연결이 끊길 때",
      () => vi.stubGlobal("fetch", async () => await Promise.reject(new TypeError("끊김"))),
    ],
  ])("내용을 읽지 못하면 서명 주소를 바로 연다: %s", async (_, breakFetch) => {
    breakFetch();
    await show(convex, <Screen />);
    await press("내려받기");
    await settle();
    expect(clicked).toEqual([{ href: UrlOfFile, download: "", target: "_blank" }]);
    expect(control("a", "파일 열기").getAttribute("href")).toBe(UrlOfFile);
  });

  it("서버가 주소를 주지 않으면 그 줄에 이유를 남긴다", async () => {
    convex.handlers["exports:getDownloadUrl"] = async () =>
      await Promise.reject(new ConvexError({ code: "export-file-gone" }));
    await show(convex, <Screen />);
    await press("내려받기");
    expect(document.querySelector("li [role=alert]")?.textContent).toBe(
      "파일이 지워졌습니다. 다시 내보내 주세요.",
    );
    expect(clicked).toEqual([]);
  });
});
