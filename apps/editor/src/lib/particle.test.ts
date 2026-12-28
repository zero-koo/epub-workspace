import { expect, it } from "vitest";
import { particleAfter, titleAsObject } from "./particle.js";

it.each([
  ["봄밤", "『봄밤』을"],
  ["나무", "『나무』를"],
  ["나는 신이다!", "『나는 신이다!』를"],
  ["12화", "『12화』를"],
  ["1984", "『1984』를"],
  ["1부 3", "『1부 3』을"],
  ["Love", "『Love』를"],
  ["끝(完)", "『끝(完)』를"],
])("제목 「%s」의 조사를 맞춘다", (title, expected) => {
  expect(titleAsObject(title)).toBe(expected);
});

it("ISBN 은 「엔」으로 읽어 받침이 있다", () => {
  expect(particleAfter("ISBN", "이", "가")).toBe("이");
});
