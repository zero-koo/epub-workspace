// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { close, FakeConvex, press, settle, show } from "../library/fakeConvex.js";
import { Trash, timeLeft } from "./index.js";
import { titleAsObject } from "./title.js";

const DAY = 24 * 60 * 60 * 1000;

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
  });

  it("서버가 주는 200권을 모두 그린다", async () => {
    const data = Array.from({ length: 200 }, (_, index) => ({
      _id: `p${index}`,
      title: `책 ${index}`,
      deletedAt: Date.now(),
    }));
    await convex.reply({ data });
    expect(document.querySelectorAll("main li")).toHaveLength(200);
  });
});

it("옮긴 날과 남은 날을 적는다", () => {
  const deletedAt = new Date(2026, 11, 25, 10).getTime();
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
