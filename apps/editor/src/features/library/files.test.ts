import { expect, it } from "vitest";
import { chooseFiles } from "./files.js";

const sized = (name: string, size: number): File => ({ name, size }) as File;

it("셋까지 시작하고 나머지는 알린다", () => {
  const files = ["1", "2", "3", "4", "5"].map((name) => sized(`${name}.epub`, 1));
  const { accepted, refused } = chooseFiles(files);
  expect(accepted).toEqual(files.slice(0, 3));
  expect([...refused]).toEqual([
    [
      "한 번에 세 권까지 가져올 수 있습니다. 앞의 책이 끝난 뒤 다시 골라 주세요.",
      ["4.epub", "5.epub"],
    ],
  ]);
});

it("형식이 다르거나 비었거나 80 MB 를 넘으면 시작하지 않고, 셋에도 세지 않는다", () => {
  const good = sized("봄밤.EPUB", 80_000_000);
  const { accepted, refused } = chooseFiles([
    sized("a.pdf", 1),
    sized("epub", 1),
    sized("빈.epub", 0),
    sized("큰.epub", 80_000_001),
    good,
  ]);
  expect(accepted).toEqual([good]);
  expect([...refused]).toEqual([
    ["EPUB 파일이 아니거나 파일이 깨졌습니다.", ["a.pdf", "epub"]],
    ["빈 파일입니다.", ["빈.epub"]],
    ["책이 너무 큽니다. 80 MB, 풀었을 때 200 MB까지 가져올 수 있습니다.", ["큰.epub"]],
  ]);
});
