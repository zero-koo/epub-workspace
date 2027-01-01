/** 목록에 보이는 줄. 부를 접으면 그 안의 챕터는 지금 챕터만 남는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type Anchor,
  anchorOf,
  chaptersIn,
  endOfPart,
  isPart,
  isSameOutline,
  type Outline,
  type OutlineItem,
  type Part,
  type Place,
  placeChapter,
  placePart,
} from "@epub/backend/convex/lib/outline.js";
import type { Chapter } from "./chapter.js";

interface Located {
  key: string;
  /** 같은 부나 맨 위에서 몇 번째인지. 0 부터 센다. */
  position: number;
  /** 같은 부나 맨 위에 있는 수. */
  count: number;
}

export interface PartLine extends Located {
  part: Part;
  isOpen: boolean;
}

export interface ChapterLine extends Located {
  chapter: Chapter;
  /** 부 밖이면 `null` 이다. */
  within: Part | null;
}

export type Line = PartLine | ChapterLine;

export const isPartLine = (line: Line): line is PartLine => "part" in line;

/** 줄의 열쇠. 부의 id 와 챕터의 id 가 겹치지 않는다. */
export const keyOf = (anchor: Anchor): string =>
  "partId" in anchor ? `part:${anchor.partId}` : anchor.chapterId;

export interface Shown {
  outline: Outline;
  chapters: readonly Chapter[];
  collapsed: ReadonlySet<string>;
  currentId: Id<"chapters"> | null;
}

export function linesOf({ outline, chapters, collapsed, currentId }: Shown): Line[] {
  const byId = new Map(chapters.map((chapter) => [chapter._id, chapter]));
  const lineOf = (chapterId: Id<"chapters">, at: Omit<ChapterLine, "key" | "chapter">): Line[] => {
    const chapter = byId.get(chapterId);
    return chapter === undefined ? [] : [{ ...at, chapter, key: chapterId }];
  };
  return outline.flatMap((item, position): Line[] => {
    const at = { position, count: outline.length };
    if (!isPart(item)) {
      return lineOf(item.chapterId, { ...at, within: null });
    }
    const isOpen = !collapsed.has(item.partId);
    const count = item.chapterIds.length;
    return [
      { ...at, key: keyOf(item), part: item, isOpen },
      ...item.chapterIds.flatMap((chapterId, index) =>
        isOpen || chapterId === currentId
          ? lineOf(chapterId, { position: index, count, within: item })
          : [],
      ),
    ];
  });
}

/** 줄의 높이. 첫 줄이 아닌 부의 위에는 틈이 있다. */
export interface Heights {
  row: number;
  gap: number;
}

export const gapAbove = (lines: readonly Line[], index: number, { gap }: Heights): number => {
  const line = lines[index];
  return index > 0 && line !== undefined && isPartLine(line) ? gap : 0;
};

/** 줄마다 위쪽 끝의 자리. 마지막은 목록 전체의 높이다. */
export function topsOf(lines: readonly Line[], heights: Heights): number[] {
  const tops = [0];
  for (const index of lines.keys()) {
    tops.push((tops[index] ?? 0) + gapAbove(lines, index, heights) + heights.row);
  }
  return tops;
}

/** 놓으면 갈 자리와 그것을 보이는 법. */
export type Drop<Target> = Target & {
  mark:
    | { kind: "line"; y: number; isInside: boolean }
    /** 접힌 부에 놓는다. */
    | { kind: "part"; partId: string };
};

interface Surface {
  outline: Outline;
  lines: readonly Line[];
  tops: readonly number[];
}

/** `y` 아래의 줄과, 그 줄의 아래쪽 절반인지. 목록 밖이면 가까운 끝의 줄이다. */
function lineAt({ lines, tops }: Surface, y: number) {
  const total = tops.at(-1) ?? 0;
  const found = lines.findIndex((_, at) => y < (tops[at + 1] ?? 0));
  const index = found === -1 ? lines.length - 1 : found;
  const [top = 0, bottom = 0] = tops.slice(index, index + 2);
  return { line: lines[index], top, bottom, isLower: y >= (top + bottom) / 2, isBelow: y > total };
}

/**
 * 끄는 챕터를 `y` 에 놓으면 갈 자리. 줄의 위쪽 절반은 그 줄의 앞, 아래쪽 절반은 뒤이고 그 줄과 같은 부에 든다. 부의 이름
 * 아래쪽 절반은 부의 안이다. 펼쳤으면 맨 앞, 접었으면 맨 끝이다. 제자리면 `null` 이다.
 */
export function chapterDropAt(
  surface: Surface,
  chapterId: Id<"chapters">,
  y: number,
): Drop<{ place: Place }> | null {
  const { outline } = surface;
  const { line, top, bottom, isLower, isBelow } = lineAt(surface, y);
  if (line === undefined) {
    return null;
  }
  const beside = (items: Outline, anchor: Anchor, partId: string | null): Place => {
    const index = items.findIndex((item) => keyOf(anchorOf(item)) === keyOf(anchor));
    const before = items.slice(0, index + (isLower ? 1 : 0)).map(anchorOf);
    const after = before.findLast((each) => keyOf(each) !== chapterId);
    return { partId, after: after ?? null };
  };
  const marked = (place: Place, shownAs: Drop<object>["mark"]) => {
    const next = placeChapter(outline, chapterId, place);
    return next === null || isSameOutline(next, outline) ? null : { place, mark: shownAs };
  };
  const mark = { kind: "line", y: isLower ? bottom : top, isInside: false } as const;

  if (isBelow) {
    const last = outline.findLast((item) => isPart(item) || item.chapterId !== chapterId);
    return marked({ partId: null, after: last ? anchorOf(last) : null }, mark);
  }
  if (!isPartLine(line)) {
    const { chapter, within } = line;
    const items = within
      ? within.chapterIds.map((id): OutlineItem => ({ chapterId: id }))
      : outline;
    const place = beside(items, { chapterId: chapter._id }, within?.partId ?? null);
    return marked(place, { ...mark, isInside: within !== null });
  }
  const { part, isOpen } = line;
  if (!isLower) {
    return marked(beside(outline, part, null), mark);
  }
  if (isOpen) {
    return marked({ partId: part.partId, after: null }, { ...mark, isInside: true });
  }
  const chapterIds = part.chapterIds.filter((id) => id !== chapterId);
  return marked(endOfPart({ ...part, chapterIds }), { kind: "part", partId: part.partId });
}

/** 끄는 부를 `y` 에 놓으면 그 앞에 올 것. 부는 다른 부 안에 들어가지 않는다. 제자리면 `null` 이다. */
export function partDropAt(
  surface: Surface,
  partId: string,
  y: number,
): Drop<{ after: Anchor | null }> | null {
  const { outline, lines, tops } = surface;
  const { line } = lineAt(surface, y);
  if (line === undefined) {
    return null;
  }
  const isUnder = (each: Line, block: OutlineItem) =>
    isPartLine(each) ? each.part === block : chaptersIn(block).includes(each.chapter._id);
  const index = outline.findIndex((block) => isUnder(line, block));
  const item = outline[index];
  if (item === undefined) {
    return null;
  }
  const top = tops[lines.findIndex((each) => isUnder(each, item))] ?? 0;
  const bottom = tops[lines.findLastIndex((each) => isUnder(each, item)) + 1] ?? 0;
  const isLower = y >= (top + bottom) / 2;
  const previous = outline
    .slice(0, index + (isLower ? 1 : 0))
    .findLast((each) => !(isPart(each) && each.partId === partId));
  const after = previous ? anchorOf(previous) : null;
  const next = placePart(outline, partId, after);
  return next === null || isSameOutline(next, outline)
    ? null
    : { after, mark: { kind: "line", y: isLower ? bottom : top, isInside: false } };
}
