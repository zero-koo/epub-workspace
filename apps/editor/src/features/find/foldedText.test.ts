import { assert, constantFrom, property, string, tuple } from "fast-check";
import { describe, expect, it } from "vitest";
import { foldText, rangesOf } from "./foldedText.js";

const nfd = (text: string) => text.normalize("NFD");
/** `text` 에서 찾은 자리의 원래 글자. */
const hits = (text: string, query: string) =>
  rangesOf(foldText(text), foldText(query).text).map(({ from, to }) => text.slice(from, to));

describe("원래 글에서 찾은 자리", () => {
  it("NFC 로 친 말을 NFD 글에서 찾고, 자리는 풀어 쓴 글자를 덮는다", () => {
    const text = `${nfd("각주와 한글")} 각주와 한글`;
    expect(hits(text, "한글")).toEqual([nfd("한글"), "한글"]);
  });

  it("NFD 로 친 말도 NFC 글에서 찾는다", () => {
    expect(hits("각주와 한글", nfd("한글"))).toEqual(["한글"]);
  });

  it("받침이 다른 글자는 찾지 않는다", () => {
    expect(hits(nfd("한글 하늘"), "하")).toEqual([nfd("하")]);
  });

  it("영어와 그리스어의 대소문자를 가리지 않는다", () => {
    expect(hits("Epub, EPUB, epub", "ePub")).toEqual(["Epub", "EPUB", "epub"]);
    expect(hits("ΟΔΟΣ οδος", "οδοσ")).toEqual(["ΟΔΟΣ", "οδος"]);
  });

  it("맞추면 길이가 달라지는 글자 뒤에서도 자리가 맞다", () => {
    // `İ` 는 소문자가 두 자리, U+2F800 은 NFC 가 한 자리, U+0958 은 NFC 가 두 자리다.
    expect(hits("İ\u{2f800}\u0958👩‍💻 끝", "끝")).toEqual(["끝"]);
    expect(hits("cafe\u0301 끝", "café")).toEqual(["cafe\u0301"]);
  });

  it("겹치지 않게 앞에서부터 찾는다", () => {
    expect(rangesOf(foldText("하하하하하"), "하하")).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
  });

  it("찾는 말이 비면 찾지 않는다", () => {
    expect(rangesOf(foldText("글"), "")).toEqual([]);
  });

  it("어떤 글 사이에 두어도 말을 찾고, 찾은 자리의 글은 찾는 말과 같다", async () => {
    const around = string({ unit: "binary", maxLength: 12 });
    const word = constantFrom("한글", nfd("한글"), "Epub", "é끝");
    await assert(
      property(tuple(around, word, around), ([before, query, after]) => {
        const text = `${before} ${query} ${after}`;
        const ranges = rangesOf(foldText(text), foldText(query).text);
        const at = before.length + 1;
        expect(ranges).toContainEqual({ from: at, to: at + query.length });
        for (const { from, to } of ranges) {
          expect(foldText(text.slice(from, to)).text).toBe(foldText(query).text);
        }
      }),
    );
  });
});
