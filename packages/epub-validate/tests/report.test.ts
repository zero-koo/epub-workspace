import { describe, expect, it } from "vitest";
import { checkIssues, pickIssues } from "../src/index.js";

const location = (path: string | null, line: number, column: number) => ({ path, line, column });

const message = (fields: object = {}) => ({
  ID: "RSC-005",
  severity: "ERROR",
  message: "문구",
  additionalLocations: 0,
  locations: [location("OEBPS/c1.xhtml", 3, 7)],
  ...fields,
});

const report = (...messages: unknown[]) => ({ messages, checker: { path: "./book.epub" } });

describe("pickIssues", () => {
  it("문구와 위치의 짝마다 이슈 하나를 준다", () => {
    const locations = [location("a.xhtml", 1, 2), location("b.xhtml", 3, 4)];
    const issue = { severity: "error", code: "RSC-005", message: "문구" };
    expect(pickIssues(report(message({ locations, additionalLocations: 9 })))).toEqual({
      issues: [
        { ...issue, path: "a.xhtml", line: 1, column: 2 },
        { ...issue, path: "b.xhtml", line: 3, column: 4 },
      ],
      omittedIssues: 9,
    });
  });

  it("파일 전체에 관한 이슈에는 위치도 러너 안의 경로도 없다", () => {
    const whole = message({ ID: "PKG-008", locations: [location("./book.epub", -1, -1)] });
    const nowhere = message({ ID: "PKG-008", locations: [] });
    const issue = { severity: "error", code: "PKG-008", message: "문구" };
    expect(pickIssues(report(whole, nowhere))?.issues).toEqual([issue, issue]);
  });

  it("심각한 것부터 500개를 남기고 나머지는 센다", () => {
    const warnings = Array.from({ length: 600 }, () => message({ severity: "WARNING" }));
    const found = pickIssues(report(...warnings, message({ severity: "FATAL" }), message()));
    expect(found?.issues).toHaveLength(500);
    expect(found?.issues.slice(0, 3).map(({ severity }) => severity)).toEqual([
      "fatal",
      "error",
      "warning",
    ]);
    expect(found?.omittedIssues).toBe(102);
  });

  it("긴 문구와 경로를 자르고 반쪽 글자를 남기지 않는다", () => {
    const text = `${"가".repeat(499)}😀`;
    const locations = [location(`${"a".repeat(149)}😀`, 1, 1)];
    expect(pickIssues(report(message({ message: text, locations })))?.issues).toEqual([
      expect.objectContaining({ message: "가".repeat(499), path: "a".repeat(149) }),
    ]);
  });

  it.each([
    ["객체가 아님", []],
    ["이슈 목록이 없음", { checker: { path: "a" } }],
    ["checker 가 없음", { messages: [] }],
    ["이슈가 객체가 아님", report("RSC-005")],
    ["모르는 심각도", report(message({ severity: "SCARY" }))],
    ["규칙 id 가 아님", report(message({ ID: "<script>" }))],
    ["문구가 없음", report(message({ message: null }))],
    ["위치 목록이 없음", report(message({ locations: null }))],
    ["위치가 객체가 아님", report(message({ locations: [1] }))],
    ["경로가 글자가 아님", report(message({ locations: [location(null, 1, 1)] }))],
    ["줄이 정수가 아님", report(message({ locations: [location("a", 1.5, 1)] }))],
    ["뺀 수가 음수", report(message({ additionalLocations: -1 }))],
  ])("망가진 보고서는 받지 않는다: %s", (_, broken) => {
    expect(pickIssues(broken)).toBeNull();
  });
});

describe("checkIssues", () => {
  const issue = { severity: "error", code: "RSC-005", message: "문구", path: "a", line: 1 };

  it("추린 이슈를 다시 검사해도 그대로다", () => {
    const found = pickIssues(report(message(), message({ severity: "WARNING" })));
    expect(checkIssues(JSON.parse(JSON.stringify(found)))).toEqual(found);
  });

  it("모르는 필드는 버린다", () => {
    const found = { issues: [{ ...issue, context: "원고" }], omittedIssues: 0 };
    expect(checkIssues(found)?.issues).toEqual([issue]);
  });

  it.each([
    ["객체가 아님", null],
    ["목록이 없음", { omittedIssues: 0 }],
    ["뺀 수가 없음", { issues: [] }],
    ["이슈가 객체가 아님", { issues: [null], omittedIssues: 0 }],
    ["줄이 0", { issues: [{ ...issue, line: 0 }], omittedIssues: 0 }],
  ])("모양이 다르면 받지 않는다: %s", (_, broken) => {
    expect(checkIssues(broken)).toBeNull();
  });
});
