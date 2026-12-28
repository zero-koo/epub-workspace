import { expect, it } from "vitest";
import { indexAtGap, placeAfter, previousAt, type Step, stepFrom } from "./order.js";

const book = ["가", "나", "다", "라"].map((_id) => ({ _id }));
const idsOf = (items: { _id: string }[]) => items.map(({ _id }) => _id).join("");
const moveTo = (from: number, to: number) =>
  idsOf(placeAfter(book, book[from]!._id, previousAt(book, from, to)));

it.each([
  [1, 0, "나가다라"],
  [0, 1, "나가다라"],
  [0, 3, "나다라가"],
  [3, 0, "라가나다"],
  [1, 2, "가다나라"],
  [2, 2, "가나다라"],
])("%i 번째를 %i 번째로 옮긴다", (from, to, expected) => {
  expect(moveTo(from, to)).toBe(expected);
});

it("끌어 놓은 틈의 자리에 온다", () => {
  const gaps = [0, 1, 2, 3, 4];
  expect(gaps.map((gap) => moveTo(1, indexAtGap(1, gap)))).toEqual([
    "나가다라",
    "가나다라",
    "가나다라",
    "가다나라",
    "가다라나",
  ]);
});

it.each<[Step, number[]]>([
  ["up", [0, 0, 1]],
  ["down", [1, 2, 2]],
  ["top", [0, 0, 0]],
  ["bottom", [2, 2, 2]],
])("%s 는 끝을 넘지 않는다", (step, expected) => {
  expect([0, 1, 2].map((index) => stepFrom(index, step, 3))).toEqual(expected);
});

it("그 사이에 지워진 챕터가 끼면 순서를 그대로 둔다", () => {
  expect(placeAfter(book, "마", null)).toEqual(book);
  expect(placeAfter(book, "가", "마")).toEqual(book);
});
