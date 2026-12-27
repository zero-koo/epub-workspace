import { describe, expect, it } from "vitest";
import {
  countCharacters,
  formatCount,
  formatDay,
  formatLanguage,
  formatMoment,
  formatSaveAge,
} from "./format.js";

const SEOUL = "Asia/Seoul";
const seoul = (text: string): number => Date.parse(`${text}+09:00`);

describe("formatMoment", () => {
  const now = seoul("2026-12-28T00:10:00");

  it.each([
    ["방금 지난 자정", "2026-12-28T00:00:00", "00:00"],
    ["자정 1분 전", "2026-12-27T23:59:00", "어제 23:59"],
    ["어제의 첫 순간", "2026-12-27T00:00:00", "어제 00:00"],
    ["그저께", "2026-12-26T23:59:00", "12월 26일 23:59"],
    ["지난해", "2025-12-28T00:10:00", "2025년 12월 28일 00:10"],
  ])("%s", (_, at, text) => {
    expect(formatMoment(seoul(at), now, SEOUL)).toBe(text);
  });

  it("해가 바뀌어도 하루 전은 어제이고, 이틀 전부터 해를 적는다", () => {
    const newYear = seoul("2027-01-01T09:00:00");

    expect(formatMoment(seoul("2026-12-31T23:59:00"), newYear, SEOUL)).toBe("어제 23:59");
    expect(formatMoment(seoul("2026-12-30T23:59:00"), newYear, SEOUL)).toBe(
      "2026년 12월 30일 23:59",
    );
  });

  it("같은 순간도 시간대마다 날과 시각이 다르다", () => {
    const at = Date.parse("2026-12-31T16:00:00Z");
    const later = Date.parse("2026-12-31T17:00:00Z");

    expect(formatMoment(at, later, SEOUL)).toBe("01:00");
    expect(formatMoment(at, later, "America/New_York")).toBe("11:00");
    expect(formatMoment(at, Date.parse("2027-01-01T05:00:00Z"), "America/New_York")).toBe(
      "어제 11:00",
    );
  });

  it("하루가 23시간이나 25시간인 날에도 어제를 안다", () => {
    const newYork = "America/New_York";

    // 2026-03-08 은 23시간, 2026-11-01 은 25시간이다.
    expect(
      formatMoment(
        Date.parse("2026-03-08T00:30:00-05:00"),
        Date.parse("2026-03-09T23:30:00-04:00"),
        newYork,
      ),
    ).toBe("어제 00:30");
    expect(
      formatMoment(
        Date.parse("2026-11-01T00:30:00-04:00"),
        Date.parse("2026-11-01T23:30:00-05:00"),
        newYork,
      ),
    ).toBe("00:30");
  });
});

it("formatDay 는 해가 다를 때만 해를 적는다", () => {
  const now = seoul("2027-01-01T00:00:00");

  expect(formatDay(now, now, SEOUL)).toBe("1월 1일");
  expect(formatDay(now - 1, now, SEOUL)).toBe("2026년 12월 31일");
});

it.each([
  [0, "방금"],
  [999, "방금"],
  // 서버의 시계가 이 기기보다 빠르다.
  [-5000, "방금"],
  [1000, "1초 전"],
  [59_999, "59초 전"],
  [60_000, "1분 전"],
  [3_599_999, "59분 전"],
  [3_600_000, "13:00"],
])("저장한 지 %i ms 면 「%s」", (age, text) => {
  const now = seoul("2026-12-28T14:00:00");

  expect(formatSaveAge(now - age, now, SEOUL)).toBe(text);
});

it("수에 쉼표를 넣고, 글자는 코드 포인트로 센다", () => {
  expect(formatCount(4812)).toBe("4,812");
  expect(countCharacters("봄밤 😀")).toBe(4);
});

it("언어 태그를 한국어 이름으로 바꾸고, 태그가 아니면 그대로 준다", () => {
  expect(formatLanguage("ko")).toBe("한국어");
  expect(formatLanguage("ko_KR!")).toBe("ko_KR!");
});
