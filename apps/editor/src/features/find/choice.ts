/** 찾은 자리 가운데 바꿀 것. 모두 고른 채로 시작하고, 작가가 뺀 것만 적어 둔다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { keysOf, type Place } from "./places.js";
import { effectOf } from "./replace.js";

type ChapterId = Id<"chapters">;

/** 챕터마다 작가가 뺀 자리의 이름(`keysOf`). */
export type Excluded = ReadonlyMap<ChapterId, ReadonlySet<string>>;
export const NONE_EXCLUDED: Excluded = new Map();

export function toggled(excluded: Excluded, chapterId: ChapterId, key: string): Excluded {
  const keys = new Set(excluded.get(chapterId));
  if (!keys.delete(key)) {
    keys.add(key);
  }
  return new Map([...excluded, [chapterId, keys]]);
}

/** 바꿀 자리만 준다. */
export type Picker = (chapterId: ChapterId, places: readonly Place[]) => readonly Place[];

/** 글을 칠 때마다 책 전체를 다시 세지 않게 챕터마다 센 것을 둔다. */
export function createPicker(replacement: string, excluded: Excluded): Picker {
  const picked = new WeakMap<readonly Place[], readonly Place[]>();
  return (chapterId, places) => {
    let chosen = picked.get(places);
    if (chosen === undefined) {
      const left = excluded.get(chapterId);
      const keys = left === undefined || left.size === 0 ? null : keysOf(places);
      chosen = places.filter(
        (place, at) =>
          !(keys && left?.has(keys[at] ?? "")) && effectOf(place, replacement).kind === "change",
      );
      picked.set(places, chosen);
    }
    return chosen;
  };
}
