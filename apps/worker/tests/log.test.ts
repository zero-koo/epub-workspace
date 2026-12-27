import type { JobId } from "@epub/backend/convex/jobAccess.js";
import type { FreeText } from "@epub/backend/tests/freeText.js";
import { EpubError } from "@epub/epub";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { type LogEntry, record } from "../src/log.js";

const jobId = "job1" as JobId;
const run = { kind: "export", jobId, ms: 1, peakRssMb: 1, peakRssMbAtStart: 1 } as const;

let logged: string[];

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logged.push(line);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** 필드마다 나눠야 `error` 만 뺄 수 있다. */
type WithoutError<Entry> = Entry extends unknown ? Omit<Entry, "error"> : never;

describe("받는 값", () => {
  it("오류 말고는 아무 글이나 넣을 수 있는 자리가 없다", () => {
    expectTypeOf<FreeText<{ steps: Map<string, number> }>>().toEqualTypeOf<true>();
    expectTypeOf<FreeText<WithoutError<LogEntry>>>().toEqualTypeOf<never>();
  });

  it("글자, 모르는 이름, 모르는 필드는 타입 검사가 막는다", () => {
    const title: string = "비밀 제목";
    const book = { kind: "export", jobId, byteSize: 1, chapters: 1, assets: 1 } as const;
    const attempts = [
      // @ts-expect-error 정하지 않은 이름
      () => record({ event: title, ...run }),
      // @ts-expect-error 정하지 않은 필드
      () => record({ event: "job.finished", ...run, title }),
      // @ts-expect-error 아무 글자의 id
      () => record({ event: "job.finished", ...run, jobId: title }),
      // @ts-expect-error 정하지 않은 단계
      () => record({ event: "export.measured", ...book, steps: new Map([[title, 1]]) }),
      // @ts-expect-error 정하지 않은 코드
      () => record({ event: "svg.rejected", code: title }),
    ];
    expect(attempts).toHaveLength(5);
  });
});

const named = (name: string, fields: object = {}) =>
  Object.assign(new Error("비밀 원고"), { name, ...fields });

describe("오류", () => {
  it.each<[what: string, error: unknown, expected: { error: string; code?: string }]>([
    ["우리 오류", new EpubError("drm-protected"), { error: "EpubError", code: "drm-protected" }],
    ["운영체제의 오류", named("Error", { code: "ENOSPC" }), { error: "Error", code: "ENOSPC" }],
    [
      "백엔드의 오류",
      new ConvexError({ code: "file-quota-exceeded" }),
      { error: "ConvexError", code: "file-quota-exceeded" },
    ],
    // 글자와 붙임표뿐이라 모양만 보면 코드와 같다.
    [
      "코드에 든 글",
      named("Error", { code: "my-secret-title" }),
      { error: "Error", code: "other" },
    ],
    ["코드에 든 이름", named("Error", { code: "toString" }), { error: "Error", code: "other" }],
    ["이름에 든 글", named("MySecretTitle"), { error: "other" }],
    [
      "백엔드 코드의 모양이 아님",
      new ConvexError({ code: "비밀" }),
      { error: "ConvexError", code: "other" },
    ],
    ["던진 글자", "비밀 원고", { error: "other" }],
    ["코드가 있는 객체", { name: "비밀", code: "ENOSPC" }, { error: "other" }],
    [
      "원인에 든 글",
      new TypeError("fetch failed", { cause: named("비밀") }),
      { error: "TypeError" },
    ],
  ])("%s", (_, error, expected) => {
    record({ event: "job.failed", ...run, error });
    record({ event: "svg.sanitizer_down", error });
    expect(logged.map((line) => JSON.parse(line))).toEqual([
      { event: "job.failed", ...run, ...expected },
      { event: "svg.sanitizer_down", ...expected },
    ]);
  });
});
