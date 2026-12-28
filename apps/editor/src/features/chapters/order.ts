/** 챕터의 순서를 바꾸는 셈. 끌기, 메뉴, 키보드가 모두 「몇 번째로」 하나로 모인다. */

interface Identified<Id> {
  _id: Id;
}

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

/** 줄 사이의 틈에 놓았을 때의 자리. 맨 위의 틈이 0 이고, 자기 위와 아래의 틈은 제자리다. */
export const indexAtGap = (from: number, gap: number): number => (gap > from ? gap - 1 : gap);

/** `to` 번째로 옮기면 바로 앞에 오는 것. 맨 앞이면 `null` 이다. 서버는 자리를 이것으로 받는다. */
export function previousAt<Id>(
  items: readonly Identified<Id>[],
  from: number,
  to: number,
): Id | null {
  return items[to > from ? to : to - 1]?._id ?? null;
}

/** 서버의 `chapterOps.move` 와 같은 순서를 만든다. 둘 가운데 하나라도 없으면 그대로 둔다. */
export function placeAfter<Id, Item extends Identified<Id>>(
  items: Item[],
  id: Id,
  after: Id | null,
): Item[] {
  const moving = items.find(({ _id }) => _id === id);
  const others = items.filter((item) => item !== moving);
  const previous = others.findIndex(({ _id }) => _id === after);
  if (moving === undefined || (after !== null && previous === -1)) {
    return items;
  }
  return others.toSpliced(previous + 1, 0, moving);
}
