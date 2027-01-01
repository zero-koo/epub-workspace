/** 목록에서 챕터와 부가 갈 자리를 고르는 셈. 끌기, 메뉴, 키보드가 모두 `Place` 하나로 모인다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type Anchor,
  anchorOf,
  chaptersIn,
  endOfBook,
  endOfPart,
  isPart,
  type Outline,
  type Part,
  type Place,
} from "@epub/backend/convex/lib/outline.js";

export type Step = "up" | "down" | "top" | "bottom";

/** `index` 에서 한 걸음 간 자리. 끝을 넘지 않는다. */
export function stepFrom(index: number, step: Step, count: number): number {
  switch (step) {
    case "up":
      return Math.max(index - 1, 0);
    case "down":
      return Math.min(index + 1, count - 1);
    case "top":
      return 0;
    case "bottom":
      return count - 1;
  }
}

/**
 * 한 걸음 옮긴 챕터의 자리. 더 갈 곳이 없으면 `null` 이다. 부의 끝에서는 부 밖으로 나오고, 부 옆에서는 그 부로 들어간다.
 * 맨 위와 맨 아래는 지금 있는 부 안에서, 부 밖이면 책에서다.
 */
export function chapterStep(outline: Outline, chapterId: Id<"chapters">, step: Step): Place | null {
  const index = outline.findIndex((each) => chaptersIn(each).includes(chapterId));
  const item = outline[index];
  if (item === undefined) {
    return null;
  }
  return isPart(item)
    ? stepInPart(outline, { part: item, index, chapterId }, step)
    : stepOutside(outline, index, step);
}

function stepInPart(
  outline: Outline,
  { part, index, chapterId }: { part: Part; index: number; chapterId: Id<"chapters"> },
  step: Step,
): Place | null {
  const { partId, chapterIds } = part;
  const at = chapterIds.indexOf(chapterId);
  const to = stepFrom(at, step, chapterIds.length);
  if (to !== at) {
    const previous = chapterIds[to > at ? to : to - 1];
    return { partId, after: previous === undefined ? null : { chapterId: previous } };
  }
  switch (step) {
    case "up":
      return { partId: null, after: anchorAt(outline, index - 1) };
    case "down":
      return { partId: null, after: { partId } };
    default:
      return null;
  }
}

function stepOutside(outline: Outline, index: number, step: Step): Place | null {
  const to = stepFrom(index, step, outline.length);
  const beside = outline[to];
  if (to === index || beside === undefined) {
    return null;
  }
  switch (step) {
    case "up":
      return isPart(beside)
        ? endOfPart(beside)
        : { partId: null, after: anchorAt(outline, to - 1) };
    case "down":
      return isPart(beside)
        ? { partId: beside.partId, after: null }
        : { partId: null, after: anchorOf(beside) };
    case "top":
      return { partId: null, after: null };
    case "bottom":
      return endOfBook(outline);
  }
}

const anchorAt = (outline: Outline, index: number): Anchor | null => {
  const item = index < 0 ? undefined : outline[index];
  return item === undefined ? null : anchorOf(item);
};

/** 한 걸음 옮긴 부의 앞에 올 것. 더 갈 곳이 없으면 `undefined` 다. */
export function partStep(
  outline: Outline,
  partId: string,
  step: "up" | "down",
): Anchor | null | undefined {
  const index = outline.findIndex((item) => isPart(item) && item.partId === partId);
  const to = stepFrom(index, step, outline.length);
  return to === index ? undefined : anchorAt(outline, step === "up" ? to - 1 : to);
}
