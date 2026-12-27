// @vitest-environment jsdom
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, close, FakeConvex, press, settle, show } from "../library/fakeConvex.js";
import { Trash, timeLeft } from "./index.js";
import { titleAsObject } from "./title.js";

const DAY = 24 * 60 * 60 * 1000;

const trashed = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    _id: `p${index}`,
    title: `책 ${index}`,
    deletedAt: Date.now(),
  }));
/** 줄의 첫 버튼은 「되살리기」다. */
const buttonIn = (row: Element | undefined) => row!.querySelector("button")!;

describe("화면", () => {
  let convex: FakeConvex;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    convex = new FakeConvex();
    await show(Trash, convex);
  });

  afterEach(async () => {
    await close();
    vi.useRealTimers();
  });

  it("불러오는 중에는 200ms 뒤에 회색 줄을 보인다", async () => {
    const busy = () => document.querySelector("[aria-busy=true]");
    expect(busy()?.textContent).toBe("");
    await settle(() => vi.advanceTimersByTime(200));
    expect(busy()?.textContent).toBe("휴지통을 불러오는 중");
  });

  it("못 불러오면 알리고, 다시 시도하면 새로 받는다", async () => {
    await convex.reply({ error: new Error("비밀") });
    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "휴지통을 불러오지 못했습니다.",
    );
    convex.answer = { data: [] };
    await press("다시 시도");
    expect(document.body.textContent).toContain("휴지통이 비어 있습니다.");
    // 누른 버튼이 없어졌으므로 화면의 제목에서 이어진다.
    expect(document.activeElement?.textContent).toBe("휴지통");
  });

  it("여러 권을 연달아 되살려도 까닭이 저마다의 줄에 남는다", async () => {
    const slow = Promise.withResolvers<null>();
    convex.on.set("trash:restore", async ({ projectId }: { projectId: string }) =>
      projectId === "p0"
        ? await slow.promise
        : await Promise.reject(new ConvexError({ code: "project-limit-reached" })),
    );
    await convex.reply({ data: trashed(2) });
    const [first, second] = [...document.querySelectorAll("main li")];
    await settle(() => buttonIn(first).click());
    await settle(() => buttonIn(second).click());
    expect(second?.querySelector("[role=alert]")?.textContent).toBe(
      "책은 20권까지 둘 수 있습니다. 다른 책을 휴지통으로 옮긴 뒤 되살려 주세요.",
    );
    expect(first?.querySelector("[role=alert]")).toBeNull();
    await settle(() => slow.reject(new Error("비밀")));
    expect(first?.querySelector("[role=alert]")?.textContent).toMatch(/^문제가 생겼습니다/u);
    expect(second?.querySelector("[role=alert]")).not.toBeNull();
  });

  it("영구 삭제가 실패하면 창에 알리고 책이 남는다", async () => {
    convex.on.set("trash:purgeNow", async () => await Promise.reject(new Error("비밀")));
    await convex.reply({ data: trashed(1) });
    await press("영구 삭제");
    const dialog = document.querySelector("[role=alertdialog]")!;
    const confirm = [...dialog.querySelectorAll("button")].at(-1)!;
    await settle(() => confirm.click());
    expect(dialog.querySelector("[role=alert]")?.textContent).toMatch(/^문제가 생겼습니다/u);
    expect(button("되살리기")).toBeDefined();
  });

  it("서버가 주는 200권을 모두 그린다", async () => {
    await convex.reply({ data: trashed(200) });
    expect(document.querySelectorAll("main li")).toHaveLength(200);
  });
});

it("옮긴 날과 남은 날을 적는다", () => {
  const deletedAt = new Date(2026, 11, 25, 10).getTime();
  // 기기의 시계가 서버보다 늦다.
  expect(timeLeft(deletedAt, deletedAt - 60_000)).toBe("12월 25일에 옮김 · 30일 남음");
  expect(timeLeft(deletedAt, deletedAt + 1)).toBe("12월 25일에 옮김 · 30일 남음");
  expect(timeLeft(deletedAt, deletedAt + 2 * DAY)).toBe("12월 25일에 옮김 · 28일 남음");
  expect(timeLeft(deletedAt, deletedAt + 5 * DAY + 1)).toBe("12월 25일에 옮김 · 25일 남음");
  expect(timeLeft(deletedAt, deletedAt + 30 * DAY)).toMatch(/곧 지워짐$/u);
});

it.each([
  ["봄밤", "『봄밤』을"],
  ["나무", "『나무』를"],
  ["나는 신이다!", "『나는 신이다!』를"],
  ["12화", "『12화』를"],
  ["1984", "『1984』를"],
  ["시즌 3", "『시즌 3』을"],
  ["Love", "『Love』를"],
])("%s 의 조사를 맞춘다", (title, expected) => {
  expect(titleAsObject(title)).toBe(expected);
});
