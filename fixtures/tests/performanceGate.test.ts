import { describe, expect, it } from "vitest";
import { isWithinBudget, summarize } from "../src/performanceGate.js";

const BUDGET = { name: "시험", budgetMs: 100 };
const steady = (ms: number, count = 30) => new Array<number>(count).fill(ms);

describe("두 조건 게이트", () => {
  it.each([
    ["예산 안이면 기준선보다 느려도 통과한다", steady(99), steady(10), true],
    ["예산을 넘어도 기준선의 1.2배까지는 통과한다", steady(120), steady(100), true],
    ["예산을 넘고 기준선의 1.2배도 넘으면 막는다", steady(121), steady(100), false],
    ["견줄 것이 없으면 예산만 본다", steady(101), null, false],
    // 30번 가운데 가장 느린 하나는 p95 밖이다.
    ["한 번 튄 값은 막지 않는다", [...steady(50, 29), 5000], steady(10), true],
  ])("%s", (_, head, base, expected) => {
    expect(isWithinBudget(BUDGET, { head, base })).toBe(expected);
  });

  it("30번보다 적게 재면 던진다", () => {
    expect(() => isWithinBudget(BUDGET, { head: steady(1, 29), base: null })).toThrow("적게");
  });
});

it("순서와 상관없이 중앙값, p95, 가운데 80% 의 평균을 낸다", () => {
  const samples = Array.from({ length: 100 }, (_, index) => 100 - index);
  samples[0] = 10_000;
  expect(summarize(samples)).toEqual({ count: 100, median: 50, p95: 95, trimmedMean: 50.5 });
});
