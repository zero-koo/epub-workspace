/** 찾은 자리 가운데 바꿀 것. 모두 고른 채로 시작하고, 작가가 뺀 것만 적어 둔다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Place, TextBlock } from "./places.js";
import { effectOf } from "./replace.js";

type ChapterId = Id<"chapters">;

/** 작가가 마지막으로 체크를 바꿨을 때 찾은 자리와, 그 가운데 뺀 것의 번호. */
interface Left {
  places: readonly Place[];
  indexes: ReadonlySet<number>;
}
export type Excluded = ReadonlyMap<ChapterId, Left>;
export const NONE_EXCLUDED: Excluded = new Map();
const NO_INDEXES: ReadonlySet<number> = new Set();

/** 작가가 뺀 것을 지금 찾은 자리의 번호로 준다. */
export function excludedIn(
  excluded: Excluded,
  chapterId: ChapterId,
  places: readonly Place[],
): ReadonlySet<number> {
  const left = excluded.get(chapterId);
  if (left === undefined || left.indexes.size === 0) {
    return NO_INDEXES;
  }
  return left.places === places ? left.indexes : carried(left, places);
}

export function toggled(
  excluded: Excluded,
  chapterId: ChapterId,
  { places, index }: { places: readonly Place[]; index: number },
): Excluded {
  const indexes = new Set(excludedIn(excluded, chapterId, places));
  if (!indexes.delete(index)) {
    indexes.add(index);
  }
  return new Map([...excluded, [chapterId, { places, indexes }]]);
}

/** 찾은 말이 든 블록 하나. */
interface FoundBlock {
  block: TextBlock;
  /** 자리는 블록 안에서 센다. */
  places: { from: number; to: number; index: number }[];
}

/**
 * 글이 바뀐 뒤에도 뺀 자리를 지킨다. 그대로인 블록은 그 블록의 것을 따르고, 고친 블록은 앞뒤의 같은 글을 맞춘다. 어느
 * 자리였는지 확실하지 않으면 뺀 것으로 둔다. 작가가 남기려던 말을 바꾸는 것보다 한 번 더 고르게 하는 편이 낫다.
 */
function carried({ places, indexes }: Left, next: readonly Place[]): ReadonlySet<number> {
  const before = foundBlocks(places);
  const after = foundBlocks(next);
  // 편집기는 고치지 않은 블록을 그대로 쓴다. 글이 똑같은 줄이 여럿이어도 어느 줄인지 안다.
  const known = new Set(before.map(({ block }) => block));
  const isLive = after.some(({ block }) => known.has(block));
  const nameOf = ({ block }: FoundBlock) => (isLive ? block : block.text);
  const [old, now] = [Map.groupBy(before, nameOf), Map.groupBy(after, nameOf)];
  const isPaired = before.length === after.length;
  const isLeft = ({ index }: { index: number }) => indexes.has(index);
  const hasLostLeft = before.some(
    (one) =>
      one.places.some(isLeft) &&
      (now.get(nameOf(one))?.length ?? 0) < (old.get(nameOf(one))?.length ?? 0),
  );

  const leftIn = (found: FoundBlock, at: number): FoundBlock["places"] => {
    const pair = isPaired ? before[at] : undefined;
    const isSame = pair !== undefined && nameOf(pair) === nameOf(found);
    const same = isSame ? [pair] : old.get(nameOf(found));
    if (same !== undefined) {
      return found.places.filter((_, nth) =>
        same.some((one) => one.places.filter((__, oldNth) => oldNth === nth).some(isLeft)),
      );
    }
    if (pair !== undefined) {
      return leftInEdited(pair, found, isLeft);
    }
    return hasLostLeft ? found.places : [];
  };
  return new Set(after.flatMap(leftIn).map(({ index }) => index));
}

/** 고친 블록 안에서 앞뒤의 같은 글을 맞춘다. 글이 되풀이되면 앞에서 본 자리와 뒤에서 본 자리가 다를 수 있다. */
function leftInEdited(
  before: FoundBlock,
  after: FoundBlock,
  isLeft: (place: { index: number }) => boolean,
): FoundBlock["places"] {
  const [old, now] = [before.block.text, after.block.text];
  const shorter = Math.min(old.length, now.length);
  let head = 0;
  while (head < shorter && old[head] === now[head]) {
    head += 1;
  }
  let tail = 0;
  while (tail < shorter && old.at(-1 - tail) === now.at(-1 - tail)) {
    tail += 1;
  }
  const isLeftAt = (at: number) => before.places.some((one) => one.from === at && isLeft(one));
  const isChangedLeft = before.places.some(
    (one) => isLeft(one) && one.to > head && one.from < old.length - tail,
  );
  return after.places.filter(({ from, to }) => {
    const isInHead = to <= head;
    const isInTail = from >= now.length - tail;
    return isInHead || isInTail
      ? (isInHead && isLeftAt(from)) || (isInTail && isLeftAt(from + old.length - now.length))
      : isChangedLeft;
  });
}

function foundBlocks(places: readonly Place[]): FoundBlock[] {
  const blocks: FoundBlock[] = [];
  let start = -1;
  for (const [index, place] of places.entries()) {
    if (place.start !== start) {
      ({ start } = place);
      blocks.push({ block: place.block, places: [] });
    }
    blocks.at(-1)?.places.push({ from: place.from - start, to: place.to - start, index });
  }
  return blocks;
}

/** 바꿀 자리만 준다. */
export type Picker = (chapterId: ChapterId, places: readonly Place[]) => readonly Place[];

/** 글을 칠 때마다 책 전체를 다시 세지 않게 챕터마다 센 것을 둔다. */
export function createPicker(replacement: string, excluded: Excluded): Picker {
  const picked = new WeakMap<readonly Place[], readonly Place[]>();
  return (chapterId, places) => {
    let chosen = picked.get(places);
    if (chosen === undefined) {
      const left = excludedIn(excluded, chapterId, places);
      chosen = places.filter(
        (place, at) => !left.has(at) && effectOf(place, replacement).kind === "change",
      );
      picked.set(places, chosen);
    }
    return chosen;
  };
}
