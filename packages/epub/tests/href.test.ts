import { array, assert, constantFrom, oneof, property, string } from "fast-check";
import { describe, expect, it } from "vitest";
import { relativeHref, resolveHref } from "../src/index.js";

const OPF = "OEBPS/pkg/content.opf";

describe("resolveHref", () => {
  it.each([
    ["ch1.xhtml", "OEBPS/pkg/ch1.xhtml"],
    ["text/ch1.xhtml", "OEBPS/pkg/text/ch1.xhtml"],
    ["./a//b/./c.xhtml", "OEBPS/pkg/a/b/c.xhtml"],
    ["../img/a.png", "OEBPS/img/a.png"],
    ["../../a.png", "a.png"],
    ["text/../a.png", "OEBPS/pkg/a.png"],
    ["1%ED%99%94%20%231.xhtml", "OEBPS/pkg/1화 #1.xhtml"],
    ["1화.xhtml", "OEBPS/pkg/1화.xhtml"],
    ["%2e%2e/a.png", "OEBPS/a.png"],
    ["100%.xhtml", "OEBPS/pkg/100%.xhtml"],
    ["a.xhtml?x=http://b", "OEBPS/pkg/a.xhtml"],
    [" \n a.xhtml ", "OEBPS/pkg/a.xhtml"],
  ])("%j 를 적힌 파일 기준으로 푼다", (href, path) => {
    expect(resolveHref(OPF, href)).toEqual({ kind: "file", path });
  });

  it("조각을 나눠 준다. 경로가 없으면 같은 파일이다", () => {
    expect(resolveHref("a/nav.xhtml", "b.xhtml?q#%EA%B0%80#2")).toEqual({
      kind: "file",
      path: "a/b.xhtml",
      fragment: "가#2",
    });
    expect(resolveHref("a/nav.xhtml", "#x")).toEqual({
      kind: "file",
      path: "a/nav.xhtml",
      fragment: "x",
    });
  });

  it.each([
    "../../../etc/passwd",
    "../../..",
    "../..",
    "a/../../../../b",
    "%2e%2E/%2e%2e/%2e%2e/b",
    "..%2f..%2f..%2fb",
    "a%2Fb",
    "/etc/passwd",
    "..\\..\\b",
    "a%5Cb",
  ])("%j 는 아카이브 밖이거나 위험하다", (href) => {
    expect(resolveHref(OPF, href)).toEqual({ kind: "unsafe" });
  });

  it.each([
    "http://example.com/a.png",
    "HTTPS://example.com/a.png",
    "//example.com/a.png",
    " https://example.com/a.png",
    "file:///etc/passwd",
    "data:text/plain,a",
  ])("%j 는 원격이다", (href) => {
    expect(resolveHref(OPF, href)).toEqual({ kind: "remote" });
  });
});

describe("relativeHref", () => {
  it.each([
    ["OEBPS/content.opf", "OEBPS/text/1.xhtml", "text/1.xhtml"],
    ["OEBPS/text/nav.xhtml", "OEBPS/img/a.png", "../img/a.png"],
    ["content.opf", "a b/1화.xhtml", "a%20b/1%ED%99%94.xhtml"],
    ["a/b/c.opf", "a", "../../a"],
    ["a/b.opf", "a:b", "../a%3Ab"],
  ])("%s 에서 %s 로", (from, to, href) => {
    expect(relativeHref(from, to)).toBe(href);
  });

  it("푼 것이 처음 경로와 같다", async () => {
    const segment = string({ unit: "grapheme", minLength: 1 }).filter(
      (text) => !/[/\\]|^\.{1,2}$/u.test(text),
    );
    // 좁은 이름을 섞어 폴더가 겹치게 한다.
    const path = array(oneof(constantFrom("a", "b"), segment), { minLength: 1, maxLength: 5 }).map(
      (segments) => segments.join("/"),
    );
    await assert(
      property(path, path, (from, to) => {
        expect(resolveHref(from, relativeHref(from, to))).toEqual({ kind: "file", path: to });
      }),
      { numRuns: 1000 },
    );
  });
});
