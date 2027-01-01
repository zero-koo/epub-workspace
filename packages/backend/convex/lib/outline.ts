/**
 * 챕터 목록의 짜임(docs/ARCHITECTURE.md §5.1). 부와, 부에 들지 않은 챕터가 책을 읽는 순서로 온다.
 *
 * 편집기가 답을 기다리지 않고 보일 때도 이 파일로 셈하므로 서버의 모듈을 가져오지 않는다.
 */

import type { Id } from "../_generated/dataModel.js";

type ChapterId = Id<"chapters">;

export interface Part {
  partId: string;
  title: string;
  /** 읽는 순서대로다. 비어 있을 수 있다. */
  chapterIds: ChapterId[];
}

/** 부에 들지 않은 챕터. */
export interface LooseChapter {
  chapterId: ChapterId;
}

export type OutlineItem = Part | LooseChapter;
export type Outline = OutlineItem[];

/** 목록의 한 줄을 가리킨다. */
export type Anchor = LooseChapter | Pick<Part, "partId">;

/** 챕터를 놓을 자리. `after` 는 그 부나 맨 위에서 바로 앞에 오는 것이고, 맨 앞이면 `null` 이다. */
export interface Place {
  /** 부 밖이면 `null` 이다. */
  partId: string | null;
  after: Anchor | null;
}

export const isPart = (item: OutlineItem): item is Part => "partId" in item;

const isAt = (item: OutlineItem, anchor: Anchor): boolean =>
  "partId" in anchor
    ? isPart(item) && item.partId === anchor.partId
    : !isPart(item) && item.chapterId === anchor.chapterId;

/** 부면 그 부를, 챕터면 그 챕터를 가리킨다. */
export const anchorOf = (item: OutlineItem): Anchor =>
  isPart(item) ? { partId: item.partId } : { chapterId: item.chapterId };

export const chaptersIn = (item: OutlineItem): readonly ChapterId[] =>
  isPart(item) ? item.chapterIds : [item.chapterId];

/** 부와 챕터가 같은 자리에 있다. 부의 제목은 보지 않는다. */
export const isSameOutline = (one: Outline, other: Outline): boolean =>
  one.length === other.length &&
  one.every((item, index) => {
    const match = other[index];
    return (
      match !== undefined &&
      isAt(match, anchorOf(item)) &&
      chaptersIn(item).join() === chaptersIn(match).join()
    );
  });

/** 책을 읽는 순서. */
export const orderOf = (outline: Outline): ChapterId[] => outline.flatMap(chaptersIn);

export const partOf = (outline: Outline, chapterId: ChapterId): Part | undefined =>
  outline.filter(isPart).find(({ chapterIds }) => chapterIds.includes(chapterId));

/**
 * 챕터의 순서에 목차의 묶음을 입힌다. 순서는 언제나 `order` 다. `listed` 는 목차의 순서로 온 부와 챕터다.
 *
 * 목차에 없는 챕터는 바로 앞 챕터를 따른다. 부 하나는 이어진 구간 하나이고, 챕터가 흩어져 있으면 가장 긴 구간만 부이며 나머지는
 * 부 밖에 보인다. 챕터가 없는 부는 목차에서 바로 앞에 있는 것과, 그것을 따르는 목차에 없는 챕터의 뒤에 온다.
 */
export function arrange(order: readonly ChapterId[], listed: Outline): Outline {
  const parts = new Map(listed.filter(isPart).map((part) => [part.partId, part]));
  const longest = new Map<string, ChapterId[]>();
  const runs = runsOf(order, listed);
  for (const { partId, chapterIds } of runs) {
    if (partId !== null && chapterIds.length > (longest.get(partId)?.length ?? 0)) {
      longest.set(partId, chapterIds);
    }
  }
  const outline = runs.flatMap(({ partId, chapterIds }): Outline => {
    const part = partId === null ? undefined : parts.get(partId);
    return part !== undefined && longest.get(part.partId) === chapterIds
      ? [{ ...part, chapterIds }]
      : chapterIds.map((chapterId) => ({ chapterId }));
  });
  return withEmptyParts(outline, listed);
}

/** 짜임에 아직 없는 부를 빈 부로 넣는다. */
function withEmptyParts(outline: Outline, listed: Outline): Outline {
  const shown = new Set(outline.map(keyOf));
  const followers = new Map<string | null, Part[]>([[null, []]]);
  let previous: string | null = null;
  for (const item of listed) {
    if (shown.has(keyOf(item))) {
      previous = keyOf(item);
    } else if (isPart(item)) {
      followers.set(previous, [...(followers.get(previous) ?? []), { ...item, chapterIds: [] }]);
    }
  }
  const inToc = new Set<string>(listed.flatMap((item) => [keyOf(item), ...chaptersIn(item)]));
  const placed: Outline = [];
  let waiting = followers.get(null) ?? [];
  for (const item of outline) {
    if (inToc.has(keyOf(item))) {
      placed.push(...waiting);
      waiting = followers.get(keyOf(item)) ?? [];
    }
    placed.push(item);
  }
  return [...placed, ...waiting];
}

const keyOf = (item: OutlineItem): string =>
  isPart(item) ? `part:${item.partId}` : item.chapterId;

/** 같은 부가 이어지는 구간들. */
function runsOf(order: readonly ChapterId[], listed: Outline) {
  const partIds = new Map(
    listed.flatMap((item) =>
      chaptersIn(item).map((chapterId) => [chapterId, isPart(item) ? item.partId : null] as const),
    ),
  );
  const runs: { partId: string | null; chapterIds: ChapterId[] }[] = [];
  for (const chapterId of order) {
    const last = runs.at(-1);
    const own = partIds.get(chapterId);
    const partId = own === undefined ? (last?.partId ?? null) : own;
    if (last?.partId === partId) {
      last.chapterIds.push(chapterId);
    } else {
      runs.push({ partId, chapterIds: [chapterId] });
    }
  }
  return runs;
}

export const withoutChapter = (outline: Outline, chapterId: ChapterId): Outline =>
  outline.flatMap((item): Outline => {
    if (isPart(item)) {
      return [{ ...item, chapterIds: item.chapterIds.filter((id) => id !== chapterId) }];
    }
    return item.chapterId === chapterId ? [] : [item];
  });

/** 챕터를 옮긴 짜임. 챕터, 부, 앞에 올 것 가운데 하나라도 그 자리에 없으면 `null` 이다. */
export function placeChapter(
  outline: Outline,
  chapterId: ChapterId,
  { partId, after }: Place,
): Outline | null {
  const others = withoutChapter(outline, chapterId);
  if (orderOf(others).length === orderOf(outline).length) {
    return null;
  }
  if (partId === null) {
    return insertAfter(others, { chapterId }, after);
  }
  const part = others.filter(isPart).find((each) => each.partId === partId);
  const inside =
    part &&
    insertAfter(
      part.chapterIds.map((id) => ({ chapterId: id })),
      { chapterId },
      after,
    );
  return inside
    ? others.map((item) => (item === part ? { ...part, chapterIds: orderOf(inside) } : item))
    : null;
}

/** 부를 챕터째 옮긴 짜임. 부나 앞에 올 것이 없으면 `null` 이다. */
export function placePart(outline: Outline, partId: string, after: Anchor | null): Outline | null {
  const part = outline.find((item) => isAt(item, { partId }));
  return part === undefined
    ? null
    : insertAfter(
        outline.filter((item) => item !== part),
        part,
        after,
      );
}

function insertAfter(outline: Outline, item: OutlineItem, after: Anchor | null): Outline | null {
  const previous = after === null ? -1 : outline.findIndex((each) => isAt(each, after));
  return after !== null && previous === -1 ? null : outline.toSpliced(previous + 1, 0, item);
}

/** 부의 끝. */
export function endOfPart({ partId, chapterIds }: Part): Place {
  const last = chapterIds.at(-1);
  return { partId, after: last === undefined ? null : { chapterId: last } };
}

/** 책의 끝, 부 밖. */
export function endOfBook(outline: Outline): Place {
  const last = outline.at(-1);
  return { partId: null, after: last === undefined ? null : anchorOf(last) };
}
