import { describe, expect, it } from "vitest";
import { leftText } from "./drawer.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 28);

describe("쓰지 않는 이미지에 남은 날", () => {
  it.each([
    [-0.01, "30일 뒤 지워짐"],
    [0, "30일 뒤 지워짐"],
    [18, "12일 뒤 지워짐"],
    [29.5, "1일 뒤 지워짐"],
    [30, "곧 지워짐"],
    [31, "곧 지워짐"],
  ])("빠진 지 %s일이면 「%s」", (days, text) => {
    expect(leftText(NOW - days * DAY, NOW)).toBe(text);
  });
});
