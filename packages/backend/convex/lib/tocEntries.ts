/**
 * 저장한 목차를 고치는 셈(docs/ARCHITECTURE.md §5.1). 데이터베이스에 닿지 않는다.
 *
 * 항목을 읽는 순서대로 늘어놓고 깊이를 적는다. 어떤 항목의 하위 항목은 바로 뒤에 이어지는, 더 깊은 항목들이다. 맨 위의 묶음이
 * 부다.
 */

import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { tocEntryValidator } from "../schema.js";
import {
  chaptersIn,
  isPart,
  type Outline,
  type OutlineItem,
  type Part,
  partOf,
} from "./outline.js";

export type StoredTocEntry = Infer<typeof tocEntryValidator>;

type Entries = readonly StoredTocEntry[];
type Chapter = Pick<Doc<"chapters">, "_id" | "title">;

/** `buildEpub` 이 100단계까지 받는다. */
export const MAX_DEPTH = 99;

export const chapterIdOf = (entry: StoredTocEntry | undefined): Id<"chapters"> | undefined =>
  entry !== undefined && "chapterId" in entry ? entry.chapterId : undefined;

/** 제목이 챕터 제목과 같으면 적지 않는다. */
export const linkTo = (
  { _id, title: own }: Chapter,
  depth: number,
  title: string,
): StoredTocEntry => ({
  ...{ depth, chapterId: _id },
  ...(title !== own && { title }),
});

/** 깊이와 `partId` 를 그대로 둔 채 다른 챕터를 가리키게 한다. */
const relink = (
  { depth, partId }: StoredTocEntry,
  chapter: Chapter,
  title: string,
): StoredTocEntry => ({
  ...linkTo(chapter, depth, title),
  ...(partId !== undefined && { partId }),
});

/** 깊이와 `partId` 를 그대로 둔 채 가리키는 챕터를 뗀다. */
const toHeading = (
  { depth, partId, title }: StoredTocEntry,
  chapterTitle: string,
): StoredTocEntry => ({
  ...{ depth, title: title ?? chapterTitle },
  ...(partId !== undefined && { partId }),
});

const atDepth = (entry: StoredTocEntry, depth: number): StoredTocEntry => ({
  ...entry,
  depth: Math.min(depth, MAX_DEPTH),
});

/** `index` 의 항목과 그 하위 항목이 끝나는 자리. */
function spanEnd(entries: Entries, index: number): number {
  const depth = entries[index]?.depth ?? 0;
  const next = entries.findIndex((entry, at) => at > index && entry.depth <= depth);
  return next === -1 ? entries.length : next;
}

interface Top {
  start: number;
  end: number;
  /** 아니면 챕터 하나와 그 챕터의 절들이다. */
  isPart: boolean;
}

/** 맨 위 항목의 구간들. 챕터를 가리키지 않거나 다른 챕터를 묶으면 부다. */
function topsOf(entries: Entries): Top[] {
  const starts = entries.flatMap(({ depth }, index) => (depth === 0 ? index : []));
  return starts.map((start, order) => {
    const end = starts[order + 1] ?? entries.length;
    const own = chapterIdOf(entries[start]);
    const isBundle =
      own === undefined ||
      entries[start]?.partId !== undefined ||
      entries.slice(start, end).some((entry) => (chapterIdOf(entry) ?? own) !== own);
    return { start, end, isPart: isBundle };
  });
}

/** 부마다 id 를 준다. 이미 있으면 그대로다. */
export function identifyParts(
  entries: Entries,
  newId: (index: number) => string,
): StoredTocEntry[] {
  const starts = new Set(topsOf(entries).flatMap((top) => (top.isPart ? top.start : [])));
  return entries.map((entry, index) =>
    starts.has(index) && entry.partId === undefined ? { ...entry, partId: newId(index) } : entry,
  );
}

/** 목차의 순서로 늘어놓은 부와 챕터. `identifyParts` 를 거친 목차를 받는다. 여러 번 가리킨 챕터는 처음 나온 곳의 것이다. */
export function listedIn(
  entries: Entries,
  titleOf: (chapterId: Id<"chapters">) => string,
): Outline {
  const seen = new Set<Id<"chapters">>();
  return topsOf(entries).flatMap((top): OutlineItem[] => {
    const chapterIds = entries.slice(top.start, top.end).flatMap((entry) => {
      const chapterId = chapterIdOf(entry);
      if (chapterId === undefined || seen.has(chapterId)) {
        return [];
      }
      seen.add(chapterId);
      return chapterId;
    });
    const head = entries[top.start];
    const linked = chapterIdOf(head);
    return head?.partId === undefined
      ? chapterIds.map((chapterId) => ({ chapterId }))
      : [
          {
            partId: head.partId,
            title: head.title ?? (linked === undefined ? "" : titleOf(linked)),
            chapterIds,
          },
        ];
  });
}

interface Group {
  start: number;
  end: number;
  depth: number;
  isWhole: boolean;
}

/**
 * 챕터를 가리키는 항목의 구간들. 한 파일을 절마다 가리킨 목차처럼 하위 항목에 다른 챕터가 없으면 통째로 한 구간이고 `isWhole`
 * 이다. 아니면 그 항목 하나다. 부의 항목은 언제나 하나다.
 */
function groupsOf(
  entries: Entries,
  chapterId: Id<"chapters">,
  from = 0,
  to = entries.length,
): Group[] {
  const groups: Group[] = [];
  let next = from;
  for (const [offset, entry] of entries.slice(from, to).entries()) {
    const start = from + offset;
    if (start >= next && chapterIdOf(entry) === chapterId) {
      const end = spanEnd(entries, start);
      const isWhole =
        entry.partId === undefined &&
        entries.slice(start, end).every((below) => (chapterIdOf(below) ?? chapterId) === chapterId);
      next = isWhole ? end : start + 1;
      groups.push({ start, end: next, depth: entry.depth, isWhole });
    }
  }
  return groups;
}

/**
 * 챕터의 항목(`own`, 깊이는 0 부터)과 나머지. 다른 챕터를 묶던 항목은 묶는 제목으로 `rest` 에 남고, 챕터는 제 항목을 새로 얻는다.
 * 목차에 없는 챕터면 `own` 이 비어 있다.
 */
export function takeChapter(
  entries: Entries,
  chapter: Chapter,
): { own: StoredTocEntry[]; rest: StoredTocEntry[] } {
  const groups = groupsOf(entries, chapter._id);
  const taken = new Set<number>();
  const sections = groups
    .filter(({ isWhole }) => isWhole)
    .flatMap(({ start, end, depth }) =>
      entries.slice(start, end).map((entry, offset) => {
        taken.add(start + offset);
        return atDepth(entry, entry.depth - depth);
      }),
    );
  const isBundling = groups.some(({ isWhole }) => !isWhole);
  return {
    own: isBundling
      ? [
          linkTo(chapter, 0, chapter.title),
          ...sections.map((entry) => atDepth(entry, entry.depth + 1)),
        ]
      : sections,
    rest: entries.flatMap((entry, index) => {
      if (taken.has(index)) {
        return [];
      }
      return chapterIdOf(entry) === chapter._id ? toHeading(entry, chapter.title) : entry;
    }),
  };
}

/** `index` 자리에 `depth` 로 놓인 항목을 묶는 항목. 맨 위면 없다. */
const parentAt = (entries: Entries, { index, depth }: Spot) =>
  entries.slice(0, Math.max(index, 0)).findLast((entry) => entry.depth < depth);

/** 챕터의 첫 항목을 묶는 항목. */
export function parentOf(entries: Entries, chapterId: Id<"chapters">): StoredTocEntry | undefined {
  const index = entries.findIndex((entry) => chapterIdOf(entry) === chapterId);
  return parentAt(entries, { index, depth: entries[index]?.depth ?? 0 });
}

interface Spot {
  index: number;
  depth: number;
}

/**
 * 챕터의 항목 `own` 을 `outline` 에서 챕터가 있는 자리에 넣는다. 부 안에서는 바로 앞 챕터의 항목 뒤에 같은 깊이로 간다.
 *
 * 그 자리가 원래 묶음(`parent`) 밖이고 바로 다음 챕터가 그 묶음에 있으면 다음 챕터 앞에 넣어 묶음에 남긴다.
 */
export function insertChapter(
  rest: Entries,
  own: Entries,
  {
    chapter,
    outline,
    parent,
    titleOf,
  }: {
    chapter: Chapter;
    outline: Outline;
    parent?: StoredTocEntry | undefined;
    titleOf: (chapterId: Id<"chapters">) => string;
  },
): StoredTocEntry[] {
  const at = outline.findIndex((item) => chaptersIn(item).includes(chapter._id));
  const part = partOf(outline, chapter._id);
  const start = part ? rest.findIndex(({ partId }) => partId === part.partId) : -1;
  if (part === undefined || start === -1) {
    return insertAt(rest, own, { index: afterItems(rest, outline.slice(0, at)), depth: 0 });
  }
  const spot = spotInPart(rest, { start, part, chapterId: chapter._id, parent });
  // 부가 가리키던 챕터의 앞에 온다. 부는 이제 첫 챕터를 가리키지 않으므로 묶는 제목이 된다.
  return spot.index === start
    ? insertAt(unlinkPart(rest, start, titleOf), own, { index: start + 1, depth: 1 })
    : insertAt(rest, own, spot);
}

const insertAt = (entries: Entries, own: Entries, { index, depth }: Spot): StoredTocEntry[] =>
  entries.toSpliced(index, 0, ...own.map((entry) => atDepth(entry, entry.depth + depth)));

/**
 * 맨 위에서 `items` 뒤의 자리. 목차에 없는 챕터는 건너뛰고 그 앞의 것을 쓴다. 한 챕터를 절마다 가리킨 항목이 맨 위에 이어지면
 * 그 뒤다.
 */
function afterItems(entries: Entries, items: Outline): number {
  const ends = new Map<string, number>();
  for (const { start, end, isPart: isBundle } of topsOf(entries)) {
    for (const entry of entries.slice(start, end)) {
      for (const key of [entry.partId, chapterIdOf(entry)]) {
        if (key !== undefined && (!ends.has(key) || (!isBundle && ends.get(key) === start))) {
          ends.set(key, end);
        }
      }
    }
  }
  const keyOf = (item: OutlineItem) => (isPart(item) ? item.partId : item.chapterId);
  const previous = items.findLast((item) => ends.has(keyOf(item)));
  return previous === undefined ? 0 : (ends.get(keyOf(previous)) ?? 0);
}

function spotInPart(
  entries: Entries,
  {
    start,
    part: { chapterIds },
    chapterId,
    parent,
  }: {
    start: number;
    part: Part;
    chapterId: Id<"chapters">;
    parent: StoredTocEntry | undefined;
  },
): Spot {
  const end = spanEnd(entries, start);
  const firsts = new Map<Id<"chapters">, number>();
  for (let index = end - 1; index >= start; index -= 1) {
    const linked = chapterIdOf(entries[index]);
    if (linked !== undefined) {
      firsts.set(linked, index);
    }
  }
  const at = chapterIds.indexOf(chapterId);
  const previous = chapterIds.slice(0, at).findLast((id) => firsts.has(id));
  const next = chapterIds.slice(at + 1).find((id) => firsts.has(id));
  const behind = previous && afterChapter(entries, previous, start, end);
  const index = next === undefined ? undefined : firsts.get(next);
  const ahead = index === undefined ? undefined : { index, depth: entries[index]?.depth ?? 0 };
  if (behind === undefined || ahead === undefined) {
    return behind ?? ahead ?? { index: start + 1, depth: 1 };
  }
  const staysAhead =
    parent !== undefined &&
    parentAt(entries, behind) !== parent &&
    parentAt(entries, ahead) === parent;
  return staysAhead ? ahead : behind;
}

/** 챕터의 항목 바로 뒤의 자리와 깊이. 그 항목이 다른 챕터를 묶으면 첫 하위 항목의 자리다. */
function afterChapter(
  entries: Entries,
  chapterId: Id<"chapters">,
  from: number,
  to: number,
): Spot | undefined {
  let spot: Spot | undefined;
  for (const { start, end, depth, isWhole } of groupsOf(entries, chapterId, from, to)) {
    // 멀리서 다시 가리킨 항목은 챕터의 자리가 아니다. 바로 이어지는 절만 함께 본다.
    if (spot !== undefined && start !== spot.index) {
      break;
    }
    spot = { index: end, depth: isWhole ? depth : depth + 1 };
  }
  return spot;
}

/** 부가 챕터를 가리키면, 부는 묶는 제목으로 두고 그 챕터를 첫 하위 항목으로 내린다. */
function unlinkPart(
  entries: Entries,
  start: number,
  titleOf: (chapterId: Id<"chapters">) => string,
): StoredTocEntry[] {
  const part = entries[start];
  const chapterId = chapterIdOf(part);
  return part === undefined || chapterId === undefined
    ? [...entries]
    : entries.toSpliced(start, 1, toHeading(part, titleOf(chapterId)), { depth: 1, chapterId });
}

/** 첫 항목이 `base` 깊이가 되게 올린다. 그보다 얕은 항목이 나오면 거기서부터는 그 항목에 맞춘다. */
function lift(entries: Entries, base: number): StoredTocEntry[] {
  let shift = Number.POSITIVE_INFINITY;
  return entries.map((entry) => {
    shift = Math.min(shift, entry.depth - base);
    return atDepth(entry, entry.depth - shift);
  });
}

/** 빈 부를 맨 끝에 더한다. */
export const addPart = (
  entries: Entries,
  part: Pick<Part, "partId" | "title">,
): StoredTocEntry[] => [...entries, { depth: 0, ...part }];

/**
 * `chapterId` 부터 그 챕터가 있는 부의 끝까지, 부 밖이면 다음 부의 앞까지를 새 부로 묶는다. 챕터가 목차에 있어야 하고, 부 안에
 * 보이면 `within` 에 그 부를 준다.
 */
export function startPart(
  entries: Entries,
  chapterId: Id<"chapters">,
  {
    part,
    within,
    titleOf,
  }: {
    part: Pick<Part, "partId" | "title">;
    within: Part | undefined;
    titleOf: (chapterId: Id<"chapters">) => string;
  },
): StoredTocEntry[] {
  const heading: StoredTocEntry = { depth: 0, ...part };
  if (within === undefined) {
    const tops = topsOf(entries);
    const from = entries.findIndex((entry) => chapterIdOf(entry) === chapterId);
    const start = tops.findLast((top) => top.start <= from)?.start ?? 0;
    const end = tops.find((top) => top.start > start && top.isPart)?.start ?? entries.length;
    return [
      ...entries.slice(0, start),
      heading,
      ...entries.slice(start, end).map((entry) => atDepth(entry, entry.depth + 1)),
      ...entries.slice(end),
    ];
  }
  const start = entries.findIndex(({ partId }) => partId === within.partId);
  const unlinked =
    chapterIdOf(entries[start]) === chapterId ? unlinkPart(entries, start, titleOf) : entries;
  const from = unlinked.findIndex(
    (entry, index) => index > start && chapterIdOf(entry) === chapterId,
  );
  const end = spanEnd(unlinked, start);
  return [
    ...unlinked.slice(0, from),
    heading,
    ...lift(unlinked.slice(from, end), 1),
    ...unlinked.slice(end),
  ];
}

export const renamePart = (entries: Entries, partId: string, title: string): StoredTocEntry[] =>
  entries.map((entry) => (entry.partId === partId ? { ...entry, title } : entry));

/** 부를 하위 항목째 `outline` 에서 부가 있는 자리로 옮긴다. */
export function movePart(entries: Entries, partId: string, outline: Outline): StoredTocEntry[] {
  const start = entries.findIndex((entry) => entry.partId === partId);
  const moving = entries.slice(start, spanEnd(entries, start));
  const rest = entries.toSpliced(start, moving.length);
  const at = outline.findIndex((item) => isPart(item) && item.partId === partId);
  return rest.toSpliced(afterItems(rest, outline.slice(0, at)), 0, ...moving);
}

/** 부를 없애고 하위 항목을 한 단계 올린다. 부가 가리키던 챕터와 바로 뒤의 그 챕터의 절은 챕터의 항목으로 남는다. */
export function dissolvePart(entries: Entries, partId: string): StoredTocEntry[] {
  const start = entries.findIndex((entry) => entry.partId === partId);
  const end = spanEnd(entries, start);
  const { partId: _, ...head } = entries[start] ?? { depth: 0, title: "" };
  const isLink = "chapterId" in head;
  let liftedFrom = start + 1;
  for (const group of isLink ? groupsOf(entries, head.chapterId, liftedFrom, end) : []) {
    if (group.isWhole && group.start === liftedFrom) {
      liftedFrom = group.end;
    }
  }
  return [
    ...entries.slice(0, start),
    ...(isLink ? [head, ...entries.slice(start + 1, liftedFrom)] : []),
    ...lift(entries.slice(liftedFrom, end), 0),
    ...entries.slice(end),
  ];
}

/** 견줄 때 쓰는 제목의 글. 한글의 정규형과 공백의 수는 가리지 않는다. */
const plain = (title: string) => title.normalize("NFC").replaceAll(/\s+/gu, " ").trim();

/**
 * 나눈 챕터의 목차. 한 챕터를 절마다 가리킨 항목은 그 절의 제목이 있는 쪽을 가리키게 한다. 목차에는 챕터까지만 있고 챕터
 * 안의 자리는 없어, 본문의 제목 블록과 글이 같은 것으로 찾는다(`isInTail`). 첫 항목은 원래 챕터에 남는다.
 *
 * 부 밖의 챕터에서 나온 항목은 맨 위로 올린다. 그대로 두면 원래 챕터가 새 챕터를 묶어 작가가 만들지 않은 부가 된다.
 * `isListed` 는 새 챕터의 제목과 같은 항목이 있는지다.
 */
export function splitChapter(
  entries: Entries,
  from: Chapter,
  added: Chapter,
  headings: { head: readonly string[]; tail: readonly string[] },
): { entries: StoredTocEntry[]; isListed: boolean } {
  const titleOf = (entry: StoredTocEntry) => entry.title ?? from.title;
  const own = entries.filter((entry) => chapterIdOf(entry) === from._id);
  const sides = isInTail(own.map(titleOf), headings);
  const moved = new Set(own.filter((_, index) => sides[index]));
  const retargeted = topsOf(entries).flatMap((top) => {
    const span = entries.slice(top.start, top.end);
    const first = span.findIndex((entry) => moved.has(entry));
    const linked = span.map((entry) =>
      moved.has(entry) ? relink(entry, added, titleOf(entry)) : entry,
    );
    return top.isPart || first === -1
      ? linked
      : [...linked.slice(0, first), ...lift(linked.slice(first), 0)];
  });
  return {
    entries: retargeted,
    isListed: [...moved].some((entry) => plain(titleOf(entry)) === plain(added.title)),
  };
}

/**
 * 항목마다 그 제목이 뒤쪽 글에 있는지. 같은 제목이 여럿일 수 있어 차례로 짝짓고, 차례에서 벗어난 것은 본문에 하나뿐일 때만
 * 짝짓는다. 찾지 못한 항목은 앞 항목을 따라간다.
 */
function isInTail(
  titles: readonly string[],
  { head, tail }: { head: readonly string[]; tail: readonly string[] },
): boolean[] {
  const inBody = [...head, ...tail].map(plain);
  let last = -1;
  return titles.map(plain).map((title, order) => {
    const next = inBody.indexOf(title, last + 1);
    const only = inBody.indexOf(title) === inBody.lastIndexOf(title) ? inBody.indexOf(title) : -1;
    const found = next === -1 ? only : next;
    if (found !== -1 && !(order === 0 && found >= head.length)) {
      last = found;
    }
    return last >= head.length;
  });
}

/**
 * 합친 챕터의 항목을 앞 챕터로 돌린다. 챕터 제목과 같은 항목은, 그 글이 본문의 제목 블록으로 남거나 다른 항목을 묶거나 앞
 * 챕터에 항목이 없을 때만 남기고 뺀다. 부는 언제나 남는다.
 */
export function mergeChapter(
  entries: Entries,
  merged: Chapter,
  into: Chapter,
  headings: readonly string[],
): StoredTocEntry[] {
  const isHeading = headings.map(plain).includes(plain(merged.title));
  const isIntoListed = entries.some((entry) => chapterIdOf(entry) === into._id);
  const isKept = (entry: StoredTocEntry, index: number) =>
    !isIntoListed ||
    entry.title !== undefined ||
    entry.partId !== undefined ||
    isHeading ||
    (entries[index + 1]?.depth ?? 0) > entry.depth;
  return entries.flatMap((entry, index) => {
    if (chapterIdOf(entry) !== merged._id) {
      return entry;
    }
    return isKept(entry, index) ? relink(entry, into, entry.title ?? merged.title) : [];
  });
}
