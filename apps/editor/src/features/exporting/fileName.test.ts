import { expect, it } from "vitest";
import { epubFileName } from "./fileName.js";

it.each([
  ["봄밤", "봄밤.epub"],
  ["a/b:c?", "abc.epub"],
  ['\\/:*?"<>|', "책.epub"],
  ["", "책.epub"],
  ["  \n\t ", "책.epub"],
  ["봄\u0000밤\u007f\u0085 1부\n", "봄밤 1부.epub"],
])("%j 의 파일 이름", (title, name) => {
  expect(epubFileName(title)).toBe(name);
});

it("120자로 줄이고, 두 코드 단위인 글자를 반으로 자르지 않는다", () => {
  expect(epubFileName("가".repeat(300))).toBe(`${"가".repeat(120)}.epub`);
  expect(epubFileName("📖".repeat(300))).toBe(`${"📖".repeat(120)}.epub`);
  // 잘린 끝에 남은 빈칸도 뺀다.
  expect(epubFileName(`${"가".repeat(119)} 나`)).toBe(`${"가".repeat(119)}.epub`);
});
