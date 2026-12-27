import { expect, it } from "vitest";
import { safeReturnTo } from "./returnTo.js";

it.each([
  "//evil.example",
  "/\\evil.example",
  "https://evil.example",
  "/\t/evil.example",
  "/\n\\evil.example",
  "/.//evil.example",
  "javascript:alert(1)",
  "evil.example",
  "//",
  "",
  null,
])("%j 로는 돌아가지 않고 서재로 간다", (value) => {
  expect(safeReturnTo(value)).toBe("/");
});

it.each(["/", "/trash", "/books/b1/chapters/c1?at=3.0.1", "/imports/i1#top"])(
  "%s 로 돌아간다",
  (value) => {
    expect(safeReturnTo(value)).toBe(value);
  },
);
