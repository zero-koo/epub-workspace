import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  codeMessage,
  errorCode,
  errorMessage,
  exportFailureMessage,
  importFailureMessage,
  UNKNOWN_ERROR,
} from "./messages.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("errorMessage", () => {
  it("서버의 코드를 문구로 바꾼다", () => {
    const error = new ConvexError({ code: "memo-too-long" });

    expect(errorCode(error)).toBe("memo-too-long");
    expect(errorMessage(error)).toBe("메모는 500자까지 쓸 수 있습니다.");
  });

  it.each([
    ["서버가 준 코드가 아닌 오류", new Error("비밀 원고")],
    ["모르는 코드", new ConvexError({ code: "brand-new", title: "비밀 원고" })],
    ["객체의 기본 이름", new ConvexError({ code: "toString" })],
    ["글로 온 오류", new ConvexError("비밀 원고")],
    ["오류가 아닌 것", null],
  ])("%s 는 내용을 보이지 않는다", (_, error) => {
    expect(errorCode(error)).toBeNull();
    expect(errorMessage(error)).toBe(UNKNOWN_ERROR);
  });

  it.each([
    ["title", "제목이 너무 깁니다."],
    ["publisher", "출판사가 너무 깁니다."],
    ["isbn", "ISBN이 너무 깁니다."],
    ["brandNew", "입력한 글이 너무 깁니다."],
  ])("칸 %s 의 이름과 조사를 맞춘다", (field, message) => {
    expect(errorMessage(new ConvexError({ code: "field-too-long", field }))).toBe(message);
  });

  it("없어진 이미지의 수를 적는다", () => {
    const error = new ConvexError({ code: "image-not-found", ids: ["a", "b", "c"] });

    expect(errorMessage(error)).toBe("이미지 3장이 지워져 저장할 수 없습니다.");
    expect(codeMessage("image-not-found")).toBe("이미지가 지워져 저장할 수 없습니다.");
  });

  it.each([
    ["Asia/Seoul", "오전 9시에"],
    ["Asia/Kolkata", "오전 5시 30분에"],
    ["America/Los_Angeles", "오후 4시에"],
  ])("내보내기를 다시 세는 시각은 %s 에서 「%s」다", (timeZone, time) => {
    vi.stubEnv("TZ", timeZone);
    vi.useFakeTimers({ now: Date.parse("2026-12-28T05:00:00Z") });

    expect(codeMessage("export-limit-reached")).toContain(time);
  });
});

it("작업의 실패는 가져오기와 내보내기가 다르게 말한다", () => {
  expect(importFailureMessage("deadline-exceeded")).toContain("가져오지 못했습니다");
  expect(exportFailureMessage("deadline-exceeded")).toContain("내보내지 못했습니다");
  expect(importFailureMessage("brand-new")).toBe(UNKNOWN_ERROR);
  expect(exportFailureMessage("brand-new")).toBe(UNKNOWN_ERROR);
});
