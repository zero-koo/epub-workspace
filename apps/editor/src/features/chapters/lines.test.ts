import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  isPart,
  type Outline,
  type Part,
  placeChapter,
  placePart,
} from "@epub/backend/convex/lib/outline.js";
import { expect, it } from "vitest";
import type { Chapter } from "./chapter.js";
import { chapterDropAt, isPartLine, linesOf, partDropAt, topsOf } from "./lines.js";

const idOf = (name: string) => name as Id<"chapters">;
const part = (partId: string, names: string): Part => ({
  partId,
  title: partId,
  chapterIds: names.split("").map(idOf),
});
const loose = (name: string) => ({ chapterId: idOf(name) });

/** 가, 1부(나 다), 2부(라), 마. 줄은 10, 부 위의 틈은 4 다. */
const book: Outline = [loose("가"), part("1부", "나다"), part("2부", "라"), loose("마")];

function surfaceOf(outline: Outline, collapsed: string[] = [], currentId: string | null = null) {
  const chapters = ["가", "나", "다", "라", "마"].map((name) => ({ _id: idOf(name) }) as Chapter);
  const lines = linesOf({
    ...{ outline, chapters, collapsed: new Set(collapsed) },
    currentId: currentId === null ? null : idOf(currentId),
  });
  return { outline, lines, tops: topsOf(lines, { row: 10, gap: 4 }) };
}

const textOf = (outline: Outline | null) =>
  outline
    ?.map((item) => (isPart(item) ? `${item.partId}[${item.chapterIds.join("")}]` : item.chapterId))
    .join(" ");

const namesOf = ({ lines }: ReturnType<typeof surfaceOf>) =>
  lines.map((line) => (isPartLine(line) ? line.part.partId : line.chapter._id)).join(" ");

it("펼친 부는 챕터까지, 접은 부는 이름만 보인다", () => {
  expect(namesOf(surfaceOf(book))).toBe("가 1부 나 다 2부 라 마");
  expect(namesOf(surfaceOf(book, ["1부", "2부"]))).toBe("가 1부 2부 마");
});

it("접은 부에서도 지금 챕터는 보인다", () => {
  const surface = surfaceOf(book, ["1부"], "다");
  expect(namesOf(surface)).toBe("가 1부 다 2부 라 마");
  expect(surface.lines[2]).toMatchObject({ position: 1, count: 2 });
});

it("첫 줄이 아닌 부의 위에만 틈이 있다", () => {
  expect(surfaceOf(book).tops).toEqual([0, 10, 24, 34, 44, 58, 68, 78]);
  expect(surfaceOf([part("1부", "가")]).tops).toEqual([0, 10, 20]);
});

const markAt = (y: number, isInside: boolean) => ({ kind: "line", y, isInside });

it.each([
  [
    "줄의 위쪽 절반은 그 앞",
    "마",
    2,
    { expected: "마 가 1부[나다] 2부[라]", mark: markAt(0, false) },
  ],
  [
    "부 이름의 위쪽 절반은 부 앞",
    "마",
    12,
    { expected: "가 마 1부[나다] 2부[라]", mark: markAt(10, false) },
  ],
  [
    "부 이름의 아래쪽 절반은 부의 맨 앞",
    "마",
    22,
    { expected: "가 1부[마나다] 2부[라]", mark: markAt(24, true) },
  ],
  [
    "부 안 줄의 아래쪽 절반은 그 뒤",
    "마",
    31,
    { expected: "가 1부[나마다] 2부[라]", mark: markAt(34, true) },
  ],
  [
    "부의 마지막 줄 아래는 부의 맨 끝",
    "가",
    42,
    { expected: "1부[나다가] 2부[라] 마", mark: markAt(44, true) },
  ],
  [
    "부 밖 줄의 아래쪽 절반은 부 밖",
    "나",
    76,
    { expected: "가 1부[다] 2부[라] 마 나", mark: markAt(78, false) },
  ],
  [
    "목록 아래는 책의 맨 끝",
    "나",
    500,
    { expected: "가 1부[다] 2부[라] 마 나", mark: markAt(78, false) },
  ],
])("%s에 챕터를 놓는다", (_, name, y, { expected, mark }) => {
  const drop = chapterDropAt(surfaceOf(book), idOf(name), y);
  expect(textOf(drop && placeChapter(book, idOf(name), drop.place))).toBe(expected);
  expect(drop?.mark).toEqual(mark);
});

it("접은 부에 놓으면 그 부의 맨 끝에 든다", () => {
  const drop = chapterDropAt(surfaceOf(book, ["1부"]), idOf("가"), 22);
  expect(textOf(drop && placeChapter(book, idOf("가"), drop.place))).toBe("1부[나다가] 2부[라] 마");
  expect(drop?.mark).toEqual({ kind: "part", partId: "1부" });
});

it.each([2, 8])("제자리에 놓으면 아무 일도 없다 (%i)", (y) => {
  expect(chapterDropAt(surfaceOf(book), idOf("가"), y)).toBeNull();
});

it("부 아래가 책의 끝이어도 마지막 챕터를 부 밖으로 꺼낼 수 있다", () => {
  const outline = [part("1부", "가나")];
  const drop = chapterDropAt(surfaceOf(outline), idOf("나"), 100);
  expect(textOf(drop && placeChapter(outline, idOf("나"), drop.place))).toBe("1부[가] 나");
});

it.each([
  ["맨 위", 2, "1부[나다] 가 2부[라] 마", 0],
  ["다른 부의 아래쪽 절반", 62, "가 2부[라] 1부[나다] 마", 68],
  ["목록 아래", 500, "가 2부[라] 마 1부[나다]", 78],
])("부를 %s에 놓으면 챕터째 간다", (_, y, expected, mark) => {
  const drop = partDropAt(surfaceOf(book), "1부", y);
  expect(textOf(drop && placePart(book, "1부", drop.after))).toBe(expected);
  expect(drop?.mark).toEqual(markAt(mark, false));
});

it("부를 제 챕터 위에 놓으면 아무 일도 없다", () => {
  expect(partDropAt(surfaceOf(book), "1부", 30)).toBeNull();
});
