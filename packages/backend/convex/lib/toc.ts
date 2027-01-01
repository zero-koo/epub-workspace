/**
 * 가져온 책의 목차(docs/ARCHITECTURE.md §5.1). 영구 삭제 말고 `tocs` 를 다루는 곳은 여기 하나다.
 *
 * 항목을 읽는 순서대로 늘어놓고 깊이를 적는다. 어떤 항목의 하위 항목은 바로 뒤에 이어지는, 더 깊은 항목들이다.
 */

import { ConvexError, getConvexSize, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";
import type { tocEntryValidator } from "../schema.js";
import { bumpProjectVersion } from "./projectRevision.js";

export type StoredTocEntry = Infer<typeof tocEntryValidator>;

/** `packages/epub` 의 `FlatTocEntry` 와 같은 모양이다. `chapter` 는 책에 든 챕터의 번호다. */
export interface FlatTocEntry {
  title: string;
  depth: number;
  chapter?: number;
}

type Chapter = Pick<Doc<"chapters">, "_id" | "title">;
type PlacedChapter = Pick<Doc<"chapters">, "_id" | "projectId" | "position">;
type Writer = Pick<MutationCtx, "db">;

/** Convex 배열이 담는 가장 많은 수. */
const MAX_ENTRIES = 8192;
/**
 * 문서 한도(1 MiB)의 절반. 남은 절반에 나중에 만드는 챕터의 항목이 `MAX_ENTRIES` 개까지 들어간다. 지운 챕터의 제목이
 * 묶는 제목으로 남는 만큼은 세지 않았다. 300자 제목으로 수백 번 남아야 넘친다.
 */
const MAX_SAVED_BYTES = 512 * 1024;
/** `buildEpub` 이 100단계까지 받는다. */
const MAX_DEPTH = 99;

const chapterIdOf = (entry: StoredTocEntry | undefined) =>
  entry !== undefined && "chapterId" in entry ? entry.chapterId : undefined;

/**
 * 저장한 목차를 책에 든 챕터의 번호로 바꾼다. `chapters` 는 책의 모든 챕터를 순서대로 준 것이다.
 *
 * 책에 들지 않는 챕터의 항목은 하위 항목이 있으면 묶는 제목으로 남고 없으면 빠진다. 남는 항목이 없으면 빈 배열이다.
 */
export function toFlatToc(
  entries: readonly StoredTocEntry[],
  chapters: readonly { chapterId: Id<"chapters">; title: string; isDraft: boolean }[],
  { includeDrafts }: Pick<Doc<"exports">["options"], "includeDrafts">,
): FlatTocEntry[] {
  const titles = new Map(chapters.map(({ chapterId, title }) => [chapterId, title]));
  const numbers = new Map(
    chapters
      .filter(({ isDraft }) => includeDrafts || !isDraft)
      .map(({ chapterId }, number) => [chapterId, number]),
  );
  const kept: FlatTocEntry[] = [];
  // 뒤에서부터 보면, 바로 뒤에 남은 항목이 더 깊은지로 하위 항목이 있는지 안다.
  for (const entry of entries.toReversed()) {
    const chapterId = chapterIdOf(entry);
    const chapter = chapterId && numbers.get(chapterId);
    const { depth, title = (chapterId && titles.get(chapterId)) ?? "" } = entry;
    if (chapter !== undefined) {
      kept.push({ title, depth, chapter });
    } else if ((kept.at(-1)?.depth ?? 0) > depth) {
      kept.push({ title, depth });
    }
  }
  return kept.reverse();
}

/** 없으면 목차를 챕터 제목으로 만드는 책이다. */
export async function getToc(
  { db }: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
): Promise<Doc<"tocs"> | null> {
  return await db
    .query("tocs")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .unique();
}

/**
 * 프로젝트의 목차를 `toc` 로 바꾸고 `projectVersion` 을 올린다. 챕터를 가리키는 항목이 없으면 목차를 지운다.
 *
 * 챕터를 모두 만든 뒤에 부른다. 번호는 그때의 챕터 순서로 센다. 너무 크면 `toc-too-large`, 없는 챕터를 가리키거나 깊이가
 * 맞지 않으면 `invalid-toc` 이고 아무것도 쓰지 않는다.
 */
export async function saveToc(
  ctx: Writer,
  projectId: Id<"projects">,
  toc: readonly FlatTocEntry[],
): Promise<void> {
  const chapters = await ctx.db
    .query("chapters")
    .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
    .take(MAX_ENTRIES);
  const entries = toc.map((entry, index) => {
    const deepest = Math.min((toc[index - 1]?.depth ?? -1) + 1, MAX_DEPTH);
    if (!Number.isInteger(entry.depth) || entry.depth < 0 || entry.depth > deepest) {
      throw new ConvexError({ code: "invalid-toc" });
    }
    return toStored(entry, chapters);
  });
  if (entries.length > MAX_ENTRIES || getConvexSize(entries) > MAX_SAVED_BYTES) {
    throw new ConvexError({ code: "toc-too-large" });
  }
  await write(ctx, projectId, await getToc(ctx, projectId), entries);
  await bumpProjectVersion(ctx, projectId);
}

function toStored(
  { title, depth, chapter: number }: FlatTocEntry,
  chapters: readonly Chapter[],
): StoredTocEntry {
  if (number === undefined) {
    return { depth, title };
  }
  const chapter = chapters[number];
  if (chapter === undefined) {
    throw new ConvexError({ code: "invalid-toc" });
  }
  return linkTo(chapter, depth, title);
}

async function write(
  { db }: Writer,
  projectId: Id<"projects">,
  current: Doc<"tocs"> | null,
  entries: StoredTocEntry[],
): Promise<void> {
  if (!entries.some(chapterIdOf)) {
    if (current !== null) {
      await db.delete("tocs", current._id);
    }
  } else if (current === null) {
    await db.insert("tocs", { projectId, entries });
  } else {
    await db.patch("tocs", current._id, { entries });
  }
}

/** 새 챕터의 항목을 앞 챕터의 항목 뒤에 넣는다. `projectVersion` 은 부르는 쪽이 올린다. */
export async function addToToc(ctx: Writer, chapter: PlacedChapter): Promise<void> {
  const toc = await getToc(ctx, chapter.projectId);
  if (toc !== null && toc.entries.length < MAX_ENTRIES) {
    await place(ctx, toc, chapter, {
      own: [{ depth: 0, chapterId: chapter._id }],
      rest: toc.entries,
    });
  }
}

/**
 * 옮긴 챕터의 항목을 새 자리로 옮긴다. 다른 챕터를 묶는 챕터의 항목은 그 묶음의 자리라 그대로 둔다. `projectVersion` 은 부르는
 * 쪽이 올린다.
 */
export async function moveInToc(ctx: Writer, chapter: PlacedChapter): Promise<void> {
  const toc = await getToc(ctx, chapter.projectId);
  if (toc === null) {
    return;
  }
  const [first, ...others] = groupsOf(toc.entries, chapter._id);
  if (first === undefined || [first, ...others].some(({ isWhole }) => !isWhole)) {
    return;
  }
  await place(ctx, toc, chapter, {
    ...split(toc.entries, chapter._id),
    parent: parentAt(toc.entries, first.start, first.depth),
  });
}

/** 지운 챕터의 항목을 뺀다. 다른 챕터를 묶던 항목은 묶는 제목으로 남는다. `projectVersion` 은 부르는 쪽이 올린다. */
export async function removeFromToc(
  ctx: Writer,
  { _id, projectId, title: chapterTitle }: Doc<"chapters">,
): Promise<void> {
  const toc = await getToc(ctx, projectId);
  if (toc === null) {
    return;
  }
  const entries = split(toc.entries, _id).rest.map((entry) =>
    chapterIdOf(entry) === _id ? { depth: entry.depth, title: entry.title ?? chapterTitle } : entry,
  );
  await write(ctx, projectId, toc, entries);
}

/**
 * 나눈 챕터의 목차. 한 챕터를 절마다 가리킨 항목은 그 절의 제목이 있는 쪽을 가리키게 한다. 목차에는 챕터까지만 있고 챕터
 * 안의 자리는 없어, 본문의 제목 블록과 글이 같은 것으로 찾는다(`isInTail`). 첫 항목은 원래 챕터에 남는다.
 *
 * 새 챕터의 제목과 같은 항목이 없으면 원래 챕터의 항목 뒤에 새로 넣는다. `projectVersion` 은 부르는 쪽이 올린다.
 */
export async function splitInToc(
  ctx: Writer,
  from: Doc<"chapters">,
  added: Doc<"chapters">,
  headings: { head: readonly string[]; tail: readonly string[] },
): Promise<void> {
  const toc = await getToc(ctx, from.projectId);
  if (toc === null) {
    return;
  }
  const titleOf = (entry: StoredTocEntry) => entry.title ?? from.title;
  const own = toc.entries.filter((entry) => chapterIdOf(entry) === from._id);
  const sides = isInTail(own.map(titleOf), headings);
  const moved = new Set(own.filter((_, index) => sides[index]));
  const rest = toc.entries.map((entry) =>
    moved.has(entry) ? linkTo(added, entry.depth, titleOf(entry)) : entry,
  );
  const isListed = [...moved].some((entry) => plain(titleOf(entry)) === plain(added.title));
  if (isListed || rest.length >= MAX_ENTRIES) {
    await write(ctx, from.projectId, toc, rest);
  } else {
    await place(ctx, toc, added, { own: [linkTo(added, 0, added.title)], rest });
  }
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
 * 챕터에 항목이 없을 때만 남기고 뺀다. `projectVersion` 은 부르는 쪽이 올린다.
 */
export async function mergeInToc(
  ctx: Writer,
  merged: Doc<"chapters">,
  into: Doc<"chapters">,
  headings: readonly string[],
): Promise<void> {
  const toc = await getToc(ctx, into.projectId);
  if (toc === null) {
    return;
  }
  const { entries } = toc;
  const isHeading = headings.map(plain).includes(plain(merged.title));
  const isIntoListed = entries.some((entry) => chapterIdOf(entry) === into._id);
  const isKept = (entry: StoredTocEntry, index: number) =>
    !isIntoListed ||
    entry.title !== undefined ||
    isHeading ||
    (entries[index + 1]?.depth ?? 0) > entry.depth;
  await write(
    ctx,
    into.projectId,
    toc,
    entries.flatMap((entry, index) => {
      if (chapterIdOf(entry) !== merged._id) {
        return entry;
      }
      return isKept(entry, index) ? linkTo(into, entry.depth, entry.title ?? merged.title) : [];
    }),
  );
}

/** 제목이 챕터 제목과 같으면 적지 않는다. */
const linkTo = ({ _id, title: own }: Chapter, depth: number, title: string): StoredTocEntry => ({
  ...{ depth, chapterId: _id },
  ...(title !== own && { title }),
});

/** 견줄 때 쓰는 제목의 글. 한글의 정규형과 공백의 수는 가리지 않는다. */
const plain = (title: string) => title.normalize("NFC").replaceAll(/\s+/gu, " ").trim();

/**
 * `own` 을 `rest` 에서 `chapter` 바로 앞 챕터의 항목 뒤에 넣는다. 앞 챕터에 항목이 없으면 그 앞의 것을 찾는다.
 *
 * 그 자리가 원래 묶음(`parent`) 밖이고 바로 다음 챕터가 그 묶음에 있으면 다음 챕터 앞에 넣어 묶음에 남긴다.
 */
async function place(
  ctx: Writer,
  { _id, projectId }: Doc<"tocs">,
  { position }: PlacedChapter,
  { own, rest, parent }: ReturnType<typeof split> & { parent?: StoredTocEntry | undefined },
): Promise<void> {
  const listed = new Set(rest.map(chapterIdOf));
  const preceding = ctx.db
    .query("chapters")
    .withIndex("by_project_and_position", (q) =>
      q.eq("projectId", projectId).lt("position", position),
    )
    .order("desc");
  let spot = { index: 0, depth: 0 };
  for await (const chapter of preceding) {
    if (listed.has(chapter._id)) {
      spot = placeAfter(rest, chapter._id);
      break;
    }
  }
  const next = rest.findIndex((entry, index) => index >= spot.index && "chapterId" in entry);
  const nextDepth = rest[next]?.depth ?? 0;
  if (
    parent !== undefined &&
    parentAt(rest, spot.index, spot.depth) !== parent &&
    parentAt(rest, next, nextDepth) === parent
  ) {
    spot = { index: next, depth: nextDepth };
  }
  const moved = own.map((entry) => ({
    ...entry,
    depth: Math.min(entry.depth + spot.depth, MAX_DEPTH),
  }));
  await ctx.db.patch("tocs", _id, { entries: rest.toSpliced(spot.index, 0, ...moved) });
}

/** `index` 자리에 `depth` 로 놓인 항목을 묶는 항목. 맨 위면 없다. */
const parentAt = (entries: readonly StoredTocEntry[], index: number, depth: number) =>
  entries.slice(0, Math.max(index, 0)).findLast((entry) => entry.depth < depth);

/** 챕터의 항목 바로 뒤의 자리와 깊이. 그 항목이 다른 챕터를 묶으면 첫 하위 항목의 자리다. */
function placeAfter(entries: readonly StoredTocEntry[], chapterId: Id<"chapters">) {
  let spot = { index: 0, depth: 0 };
  for (const [order, { start, end, depth, isWhole }] of groupsOf(entries, chapterId).entries()) {
    // 멀리서 다시 가리킨 항목은 챕터의 자리가 아니다. 바로 이어지는 절만 함께 본다.
    if (order > 0 && start !== spot.index) {
      break;
    }
    spot = { index: end, depth: isWhole ? depth : depth + 1 };
  }
  return spot;
}

/** 챕터만의 항목(`own`, 깊이는 0 부터)과 나머지. 다른 챕터를 묶는 항목은 나머지에 남는다. */
function split(
  entries: readonly StoredTocEntry[],
  chapterId: Id<"chapters">,
): { own: StoredTocEntry[]; rest: StoredTocEntry[] } {
  const groups = groupsOf(entries, chapterId).filter(({ isWhole }) => isWhole);
  return {
    own: groups.flatMap(({ start, end, depth }) =>
      entries.slice(start, end).map((entry) => ({ ...entry, depth: entry.depth - depth })),
    ),
    rest: entries.filter((_, index) =>
      groups.every(({ start, end }) => index < start || index >= end),
    ),
  };
}

/**
 * 챕터를 가리키는 항목의 구간들. 한 파일을 절마다 가리킨 목차처럼 하위 항목까지 모두 그 챕터의 것이면 통째로 한 구간이고
 * `isWhole` 이다. 아니면 그 항목 하나다.
 */
function groupsOf(entries: readonly StoredTocEntry[], chapterId: Id<"chapters">) {
  const groups: { start: number; end: number; depth: number; isWhole: boolean }[] = [];
  let next = 0;
  for (const [start, entry] of entries.entries()) {
    if (start >= next && chapterIdOf(entry) === chapterId) {
      const { depth } = entry;
      const after = entries.findIndex((other, index) => index > start && other.depth <= depth);
      const subtreeEnd = after === -1 ? entries.length : after;
      const isWhole = entries
        .slice(start, subtreeEnd)
        .every((below) => chapterIdOf(below) === chapterId);
      next = isWhole ? subtreeEnd : start + 1;
      groups.push({ start, end: next, depth, isWhole });
    }
  }
  return groups;
}
