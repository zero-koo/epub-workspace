import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { isPart, type Outline, placeChapter, placePart } from "@epub/backend/convex/lib/outline.js";
import { expect, it } from "vitest";
import { chapterStep, partStep, type Step, stepFrom } from "./order.js";

const idOf = (name: string) => name as Id<"chapters">;

/** `가[나다]라` 는 챕터 가, 나와 다가 든 부, 챕터 라다. 부의 id 는 왼쪽부터 0, 1 이다. */
function outlineOf(text: string): Outline {
  const blocks = text.match(/\[[^\]]*\]|[^[\]]/gu) ?? [];
  const parts = blocks.filter((block) => block.startsWith("["));
  return blocks.map((block) =>
    block.startsWith("[")
      ? {
          partId: String(parts.indexOf(block)),
          title: "",
          chapterIds: [...block.slice(1, -1)].map(idOf),
        }
      : { chapterId: idOf(block) },
  );
}
const textOf = (outline: Outline) =>
  outline.map((item) => (isPart(item) ? `[${item.chapterIds.join("")}]` : item.chapterId)).join("");

function afterStep(outline: Outline, name: string, step: Step) {
  const place = chapterStep(outline, idOf(name), step);
  const next = place && placeChapter(outline, idOf(name), place);
  return next && textOf(next);
}

it.each<[Step, number[]]>([
  ["up", [0, 0, 1]],
  ["down", [1, 2, 2]],
  ["top", [0, 0, 0]],
  ["bottom", [2, 2, 2]],
])("%s 는 끝을 넘지 않는다", (step, expected) => {
  expect([0, 1, 2].map((index) => stepFrom(index, step, 3))).toEqual(expected);
});

it.each<[string, string, Step, string | null]>([
  ["가나다", "나", "up", "나가다"],
  ["가나다", "나", "down", "가다나"],
  ["가나다", "다", "top", "다가나"],
  ["가나다", "가", "bottom", "나다가"],
  ["가나다", "가", "up", null],
  ["가나다", "다", "bottom", null],
  // 부 안에서는 부의 끝까지 가고, 그다음에 밖으로 나온다.
  ["가[나다]라", "다", "up", "가[다나]라"],
  ["가[나다]라", "나", "up", "가나[다]라"],
  ["가[나다]라", "다", "down", "가[나]다라"],
  ["[나다]", "나", "up", "나[다]"],
  ["가[나다라]", "라", "top", "가[라나다]"],
  ["가[나다라]", "나", "bottom", "가[다라나]"],
  ["가[나다]", "나", "top", null],
  // 부 옆에서는 그 부로 들어간다.
  ["가[나다]라", "가", "down", "[가나다]라"],
  ["가[나다]라", "라", "up", "가[나다라]"],
  ["가[]", "가", "down", "[가]"],
  ["가[나다]라", "가", "bottom", "[나다]라가"],
  ["가[나다]라", "라", "top", "라가[나다]"],
])("『%s』에서 %s 를 %s 로 옮기면 『%s』다", (text, name, step, expected) => {
  expect(afterStep(outlineOf(text), name, step)).toBe(expected);
});

it.each<["up" | "down", string | null]>([
  ["up", "[나다]가[라]"],
  ["down", "가[라][나다]"],
])("부는 %s 로 한 칸씩 챕터째 옮긴다", (step, expected) => {
  const outline = outlineOf("가[나다][라]");
  const after = partStep(outline, "0", step);
  const next = after === undefined ? null : placePart(outline, "0", after);
  expect(next && textOf(next)).toBe(expected);
});

it("끝에 있는 부는 더 가지 않는다", () => {
  expect(partStep(outlineOf("[가]나"), "0", "up")).toBeUndefined();
  expect(partStep(outlineOf("가[나]"), "0", "down")).toBeUndefined();
});
