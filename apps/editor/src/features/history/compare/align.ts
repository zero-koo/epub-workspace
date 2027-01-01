/** 두 글의 문단을 맞춘다. */

import { diffArrays } from "diff";
import { itemAt } from "./itemAt.js";
import type { Leaf } from "./leaves.js";

type Some<Item> = readonly [Item, ...Item[]];

export type Step =
  /** 한쪽은 언제나 하나다. 다른 쪽이 여럿이면 문단을 나누거나 합친 것이다. */
  | { kind: "pair"; before: Some<Leaf>; after: Some<Leaf> }
  | { kind: "removed" | "added"; leaf: Leaf };

/** 이보다 많이 다르면 같은 문단을 찾지 않고 모두 비슷한지로 맞춘다. */
const MAX_EDITS = 3000;
/** 맞춰 볼 짝의 수. 넘으면 글에서의 자리가 비슷한 것끼리만 본다. */
const MAX_CELLS = 250_000;
/** 이보다 짧은 글은 우연히 같을 수 있다. 바뀐 문단 사이에 끼어 있으면 다시 맞춘다. */
const WEAK_SIZE = 8;
/** 이만큼 비슷해야 같은 문단을 고친 것으로 본다. 1 이면 같다. */
const SIMILAR = 0.4;
/** 나눈 문단은 저마다 글의 이만큼이 나누기 전의 문단에 있다. */
const CONTAINED = 0.6;
/** 한 문단을 나눈 수의 상한. 사이의 빈 문단도 센다. */
const MAX_PARTS = 15;
const SPACES = /\s+/u;

export function align(before: readonly Leaf[], after: readonly Leaf[]): Step[] {
  return stretchesOf(before, after).flatMap((stretch) =>
    stretch.isSame
      ? stretch.before.map(
          (leaf, at): Step => ({
            kind: "pair",
            before: [leaf],
            after: [itemAt(stretch.after, at)],
          }),
        )
      : removedFirst(
          sectionsOf(stretch.before, stretch.after).flatMap(([old, now]) => alignGap(old, now)),
        ),
  );
}

interface Stretch {
  isSame: boolean;
  before: Leaf[];
  after: Leaf[];
}

/** 글이 같은 곳과 다른 곳. */
function stretchesOf(before: readonly Leaf[], after: readonly Leaf[]): Stretch[] {
  const changes = diffArrays(
    before.map(({ key }) => key),
    after.map(({ key }) => key),
    { maxEditLength: MAX_EDITS },
  );
  if (changes === undefined) {
    return [{ isSame: false, before: [...before], after: [...after] }];
  }
  const stretches: Stretch[] = [];
  let [left, right] = [0, 0];
  for (const { added, removed, count } of changes) {
    const isSame = !(added || removed);
    const next: Stretch = {
      isSame,
      before: added ? [] : before.slice(left, left + count),
      after: removed ? [] : after.slice(right, right + count),
    };
    left += next.before.length;
    right += next.after.length;
    const last = stretches.at(-1);
    if (!isSame && last?.isSame === false) {
      last.before.push(...next.before);
      last.after.push(...next.after);
    } else {
      stretches.push(next);
    }
  }
  return dissolveWeak(stretches);
}

/** 다른 곳 사이에 낀 짧은 글을 다른 곳에 넣는다. */
function dissolveWeak(stretches: readonly Stretch[]): Stretch[] {
  const joined: Stretch[] = [];
  for (const stretch of stretches) {
    const [gap, weak] = joined.slice(-2);
    if (!stretch.isSame && gap !== undefined && weak !== undefined && isWeak(weak)) {
      const rows = [...gap.before, ...weak.before, ...stretch.before];
      const columns = [...gap.after, ...weak.after, ...stretch.after];
      if (rows.length * columns.length <= MAX_CELLS) {
        joined.splice(-2, 2, { isSame: false, before: rows, after: columns });
        continue;
      }
    }
    joined.push(stretch);
  }
  return joined;
}

const isWeak = ({ isSame, before }: Stretch): boolean =>
  isSame && before.reduce((total, { size }) => total + size, 0) < WEAK_SIZE;

type Section = [before: readonly Leaf[], after: readonly Leaf[]];

/** 한 표로 보기에 큰 사이를 닻에서 자른다. 자른 것의 칸을 모두 더해도 한 표만큼이다. */
function sectionsOf(before: readonly Leaf[], after: readonly Leaf[]): Section[] {
  if (before.length * after.length <= MAX_CELLS) {
    return [[before, after]];
  }
  const share = MAX_CELLS / (before.length + after.length);
  const sections: Section[] = [];
  let [top, left] = [0, 0];
  let [row, column] = [0, 0];
  for (const [nextRow, nextColumn] of [
    ...anchorsOf(before, after),
    [before.length, after.length],
  ] as const) {
    const [height, width] = [nextRow - top, nextColumn - left];
    if (height * width > share * (height + width) && (row > top || column > left)) {
      sections.push([before.slice(top, row), after.slice(left, column)]);
      [top, left] = [row, column];
    }
    [row, column] = [nextRow, nextColumn];
  }
  return [...sections, [before.slice(top), after.slice(left)]];
}

type Anchor = readonly [row: number, column: number];

/** 두 글에서 저마다 한 문단에만 있는 낱말을 함께 가진 비슷한 문단들. 서로 엇갈리지 않는다. */
function anchorsOf(before: readonly Leaf[], after: readonly Leaf[]): Anchor[] {
  const columns = homesOf(after);
  const found = new Map<number, number>();
  for (const [word, row] of homesOf(before)) {
    const column = columns.get(word) ?? null;
    if (row !== null && column !== null && column < (found.get(row) ?? Number.POSITIVE_INFINITY)) {
      const [old, now] = [itemAt(before, row), itemAt(after, column)];
      if (isSimilar(commonSize(old, now), old.size, now.size)) {
        found.set(row, column);
      }
    }
  }
  return longestRising([...found].sort(([one], [other]) => one - other));
}

/** 낱말마다 그것이 든 문단의 자리. 여러 문단에 있으면 `null` 이다. */
function homesOf(leaves: readonly Leaf[]): Map<string, number | null> {
  const homes = new Map<string, number | null>();
  for (const [at, { key }] of leaves.entries()) {
    for (const word of new Set(key.split(SPACES))) {
      homes.set(word, homes.has(word) ? null : at);
    }
  }
  return homes;
}

/** 열도 차례로 커지는 가장 긴 줄. */
function longestRising(anchors: readonly Anchor[]): Anchor[] {
  interface Link {
    anchor: Anchor;
    previous: Link | undefined;
  }
  /** 길이마다 가장 작은 열로 끝나는 줄. */
  const ends: Link[] = [];
  for (const anchor of anchors) {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (itemAt(ends, middle).anchor[1] < anchor[1]) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    ends[low] = { anchor, previous: ends[low - 1] };
  }
  const line: Anchor[] = [];
  for (let link = ends.at(-1); link !== undefined; link = link.previous) {
    line.push(link.anchor);
  }
  return line.reverse();
}

/** 같은 글이 가장 많이 남는 짝을 찾는다. 짝은 서로 엇갈리지 않는다. */
function alignGap(before: readonly Leaf[], after: readonly Leaf[]): Step[] {
  const grid = createGrid(before.length, after.length);
  for (let row = 0; row <= before.length; row += 1) {
    for (const column of grid.columnsAt(row)) {
      grid.step(row, column, { down: 1, right: 0, gain: 0 });
      grid.step(row, column, { down: 0, right: 1, gain: 0 });
      const [old, now] = [before[row], after[column]];
      if (old !== undefined && now !== undefined) {
        for (const { parts, gain } of matches(old, after, column)) {
          grid.step(row, column, { down: 1, right: parts, gain });
        }
        for (const { parts, gain } of matches(now, before, row)) {
          grid.step(row, column, { down: parts, right: 1, gain });
        }
      }
    }
  }
  return grid.path().map(({ row, column, down, right }): Step => {
    const old = before.slice(row, row + down);
    const now = after.slice(column, column + right);
    if (isSome(old) && isSome(now)) {
      return { kind: "pair", before: old, after: now };
    }
    return isSome(old)
      ? { kind: "removed", leaf: old[0] }
      : { kind: "added", leaf: itemAt(now, 0) };
  });
}

const isSome = (leaves: readonly Leaf[]): leaves is Some<Leaf> => leaves.length > 0;

interface Move {
  row: number;
  column: number;
  down: number;
  right: number;
}

/** 두 글의 자리를 행과 열로 한 표. 칸마다 거기까지 남긴 글의 크기와 온 길을 적는다. 큰 표는 대각선 둘레만 둔다. */
function createGrid(rows: number, columns: number) {
  const slope = rows === 0 ? 0 : columns / rows;
  const reach = Math.ceil(Math.max(slope + 1, MAX_CELLS / (rows + 1) / 2));
  const width = Math.min(columns + 1, 2 * reach + 1);
  const startOf = (row: number): number =>
    Math.min(Math.max(Math.round(row * slope) - reach, 0), columns + 1 - width);
  const cellOf = (row: number, column: number): number | undefined => {
    const offset = column - startOf(row);
    return row > rows || offset < 0 || offset >= width ? undefined : row * width + offset;
  };
  const scores = new Float64Array((rows + 1) * width).fill(Number.NEGATIVE_INFINITY);
  /** 지난 행과 열의 수를 함께 적는다. */
  const moves = new Uint16Array(scores.length);
  const radix = MAX_PARTS + 1;
  scores[0] = 0;

  return {
    columnsAt: (row: number): number[] =>
      Array.from({ length: width }, (_, offset) => startOf(row) + offset),
    step: (
      row: number,
      column: number,
      { down, right, gain }: { down: number; right: number; gain: number },
    ): void => {
      const [from, to] = [cellOf(row, column), cellOf(row + down, column + right)];
      if (from !== undefined && to !== undefined) {
        const score = itemAt(scores, from) + gain;
        if (score > itemAt(scores, to)) {
          scores[to] = score;
          moves[to] = down * radix + right;
        }
      }
    },
    /** 처음부터 끝까지 가장 많이 남긴 길. */
    path: (): Move[] => {
      const path: Move[] = [];
      let [row, column] = [rows, columns];
      while (row > 0 || column > 0) {
        const move = itemAt(moves, cellOf(row, column) ?? -1);
        const [down, right] = [Math.floor(move / radix), move % radix];
        row -= down;
        column -= right;
        path.push({ row, column, down, right });
      }
      return path.reverse();
    },
  };
}

interface Match {
  /** `many` 에서 쓴 수. */
  parts: number;
  /** 함께 가진 글의 크기. */
  gain: number;
}

const isText = ({ block }: Leaf): boolean => block.type === "paragraph" || block.type === "heading";

const isSimilar = (shared: number, one: number, other: number): boolean =>
  shared > 0 && 2 * shared >= SIMILAR * (one + other);

/** `one` 이 `many` 의 `at` 부터 몇 개와 같은 글인지. */
function matches(one: Leaf, many: readonly Leaf[], at: number): Match[] {
  const first = itemAt(many, at);
  if (one.key === first.key) {
    return [{ parts: 1, gain: one.size + 0.5 }];
  }
  if (!(isText(one) && isText(first))) {
    return [];
  }
  const shared = commonSize(one, first);
  const whole = isSimilar(shared, one.size, first.size) ? [{ parts: 1, gain: shared }] : [];
  return shared > 0 &&
    shared >= CONTAINED * first.size &&
    hasRoomForNext(one.size - shared, many, at)
    ? [...whole, ...splits(one, many.slice(at, at + MAX_PARTS))]
    : whole;
}

/** 나눈 것이라면 다음 조각이 `left` 안에 든다. 거의 모든 짝이 여기서 걸러져 조각을 세지 않아도 된다. */
function hasRoomForNext(left: number, many: readonly Leaf[], at: number): boolean {
  for (let next = at + 1; next < at + MAX_PARTS; next += 1) {
    const size = many[next]?.size ?? Number.POSITIVE_INFINITY;
    if (size > 0) {
      return CONTAINED * size <= left;
    }
  }
  return false;
}

/** `one` 을 나눈 글이 `parts` 의 앞에서부터 둘 이상인 경우. 사이의 빈 문단은 건너뛴다. */
function splits(one: Leaf, parts: readonly Leaf[]): Match[] {
  const found: Match[] = [];
  const rest = new Map(one.grams);
  let [shared, size] = [0, 0];
  for (const [at, part] of parts.entries()) {
    const taken = take(rest, part.grams);
    if (!isText(part) || taken < CONTAINED * part.size) {
      break;
    }
    shared += taken;
    size += part.size;
    if (at > 0 && part.size > 0 && isSimilar(shared, one.size, size)) {
      found.push({ parts: at + 1, gain: shared - (at + 1) / 2 });
    }
  }
  return found;
}

function commonSize(one: Leaf, other: Leaf): number {
  const [few, many] = one.size < other.size ? [one, other] : [other, one];
  let common = 0;
  for (const [gram, count] of few.grams) {
    common += Math.min(count, many.grams.get(gram) ?? 0);
  }
  return common;
}

/** `grams` 를 `rest` 에서 덜어 내고 덜어 낸 수를 준다. */
function take(rest: Map<string, number>, grams: Leaf["grams"]): number {
  let taken = 0;
  for (const [gram, count] of grams) {
    const left = rest.get(gram) ?? 0;
    const used = Math.min(count, left);
    rest.set(gram, left - used);
    taken += used;
  }
  return taken;
}

/** 통째로 바뀐 문단이 이어지면 그때 글을 모두 보인 뒤에 지금 글을 보인다. */
function removedFirst(steps: readonly Step[]): Step[] {
  const ordered: Step[] = [];
  let added: Step[] = [];
  for (const step of steps) {
    if (step.kind === "added") {
      added.push(step);
    } else {
      if (step.kind === "pair") {
        ordered.push(...added);
        added = [];
      }
      ordered.push(step);
    }
  }
  return [...ordered, ...added];
}
