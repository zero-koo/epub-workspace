/**
 * 책의 목차(docs/ARCHITECTURE.md §5.1). 영구 삭제 말고 `tocs` 를 다루는 곳은 여기 하나다. 항목을 고치는 셈은
 * `tocEntries.ts` 에 있다.
 *
 * 챕터의 순서는 `chapters.position` 만 정하고, 목차는 묶음과 제목을 정한다. 챕터를 고치는 mutation 이 함께 고친다.
 */

import { ConvexError, getConvexSize } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";
import { arrange, chaptersIn, isPart, type Outline, orderOf, withoutChapter } from "./outline.js";
import { bumpProjectVersion } from "./projectRevision.js";
import {
  chapterIdOf,
  identifyParts,
  insertChapter,
  linkTo,
  listedIn,
  MAX_DEPTH,
  mergeChapter,
  type StoredTocEntry,
  splitChapter,
  takeChapter,
} from "./tocEntries.js";

/** `packages/epub` 의 `FlatTocEntry` 와 같은 모양이다. `chapter` 는 책에 든 챕터의 번호다. */
export interface FlatTocEntry {
  title: string;
  depth: number;
  chapter?: number;
}

type Chapter = Pick<Doc<"chapters">, "_id" | "title">;
type Writer = Pick<MutationCtx, "db">;

/** Convex 배열이 담는 가장 많은 수. */
const MAX_ENTRIES = 8192;
/**
 * 문서 한도(1 MiB)의 절반. 남은 절반에 나중에 만드는 챕터의 항목이 `MAX_ENTRIES` 개까지 들어간다. 지운 챕터의 제목이
 * 묶는 제목으로 남는 만큼은 세지 않았다. 300자 제목으로 수백 번 남아야 넘친다.
 */
const MAX_SAVED_BYTES = 512 * 1024;
/** 고친 목차의 크기. Convex 문서 하나는 1 MiB 까지다. */
const MAX_EDITED_BYTES = 1_000_000;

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
  const chapters = await chaptersOf(ctx, projectId);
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
  const current = await getToc(ctx, projectId);
  await write(ctx, projectId, current, entries.some(chapterIdOf) ? entries : []);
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

/** 항목이 없으면 목차를 지운다. */
async function write(
  { db }: Writer,
  projectId: Id<"projects">,
  current: Doc<"tocs"> | null,
  entries: StoredTocEntry[],
): Promise<void> {
  if (current === null) {
    await (entries.length > 0 && db.insert("tocs", { projectId, entries }));
  } else {
    await (entries.length === 0
      ? db.delete("tocs", current._id)
      : db.patch("tocs", current._id, { entries }));
  }
}

/** 책의 챕터와 목차를 함께 읽은 것. 목차가 없는 책이면 `entries` 는 챕터마다 한 줄이다. */
export interface Contents {
  toc: Doc<"tocs"> | null;
  entries: StoredTocEntry[];
  /** 책의 모든 챕터를 순서대로. */
  chapters: Doc<"chapters">[];
  outline: Outline;
  titleOf: (chapterId: Id<"chapters">) => string;
}

/** 책의 모든 챕터 행과 목차를 읽는다. 본문은 읽지 않는다. 책이 크면 많이 읽으므로 고치는 mutation 만 부른다. */
export const readContents = async (ctx: Writer, projectId: Id<"projects">): Promise<Contents> =>
  await contentsOf(ctx, projectId, await getToc(ctx, projectId));

/** 저장한 목차가 없으면 챕터를 읽지 않고 `null` 이다. */
export async function readListed(ctx: Writer, projectId: Id<"projects">): Promise<Contents | null> {
  const toc = await getToc(ctx, projectId);
  return toc && (await contentsOf(ctx, projectId, toc));
}

async function contentsOf(
  ctx: Writer,
  projectId: Id<"projects">,
  toc: Doc<"tocs"> | null,
): Promise<Contents> {
  const chapters = await chaptersOf(ctx, projectId);
  const titles = new Map(chapters.map(({ _id, title }) => [_id, title]));
  const titleOf = (chapterId: Id<"chapters">) => titles.get(chapterId) ?? "";
  const entries =
    toc === null ? chapters.map((chapter) => linkTo(chapter, 0, chapter.title)) : identify(toc);
  return { toc, entries, chapters, titleOf, outline: outlineOf({ chapters, titleOf }, entries) };
}

const chaptersOf = async ({ db }: Pick<QueryCtx, "db">, projectId: Id<"projects">) =>
  await db
    .query("chapters")
    .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
    .take(MAX_ENTRIES);

/** 고친 목차를 챕터의 순서에 입힌 짜임. */
export const outlineOf = (
  { chapters, titleOf }: Pick<Contents, "chapters" | "titleOf">,
  entries: readonly StoredTocEntry[],
): Outline =>
  arrange(
    chapters.map(({ _id }) => _id),
    listedIn(entries, titleOf),
  );

/**
 * 부마다 id 가 있는 항목. 가져온 뒤 한 번도 고치지 않은 목차에는 id 가 없어 자리로 만든다. 목록이 준 id 로 고칠 수 있고, 처음
 * 고칠 때 그 id 가 저장된다.
 */
const identify = ({ entries }: Doc<"tocs">) => identifyParts(entries, (index) => `toc-${index}`);

/**
 * 목차의 부와 챕터를 목차의 순서로 준다. 부가 없으면 비어 있다. 챕터의 순서와 맞추는 일은 `arrange` 가 한다.
 */
export async function listParts(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
): Promise<Outline> {
  const toc = await getToc(ctx, projectId);
  const entries = toc === null ? [] : identify(toc);
  const parts = entries.filter(({ partId }) => partId !== undefined);
  if (parts.length === 0) {
    return [];
  }
  const untitled = parts.flatMap((part) =>
    part.title === undefined ? (chapterIdOf(part) ?? []) : [],
  );
  const linked = await Promise.all(
    untitled.map(async (chapterId) => await ctx.db.get("chapters", chapterId)),
  );
  const titles = new Map(linked.map((chapter) => [chapter?._id, chapter?.title]));
  return listedIn(entries, (chapterId) => titles.get(chapterId) ?? "");
}

/**
 * 고친 항목을 저장한다. 부와 챕터가 모두 없으면 목차를 지우고, 너무 크면 `toc-full` 이다. `projectVersion` 은 부르는 쪽이
 * 올린다.
 */
export async function saveEntries(
  ctx: Writer,
  projectId: Id<"projects">,
  toc: Doc<"tocs"> | null,
  edited: readonly StoredTocEntry[],
): Promise<void> {
  const entries = identifyParts(edited, () => crypto.randomUUID());
  if (entries.length > MAX_ENTRIES || getConvexSize(entries) > MAX_EDITED_BYTES) {
    throw new ConvexError({ code: "toc-full" });
  }
  await write(ctx, projectId, toc, entries);
}

/** 목차에 한 줄을 더 적을 수 있다. */
export const hasRoom = (entries: readonly StoredTocEntry[]): boolean =>
  entries.length < MAX_ENTRIES;

/** 챕터마다, 들어 있는 부나 바로 앞에 있는 부. */
function spotsOf(outline: Outline): Map<Id<"chapters">, string> {
  const spots = new Map<Id<"chapters">, string>();
  let behind = "";
  for (const item of outline) {
    for (const chapterId of chaptersIn(item)) {
      spots.set(chapterId, isPart(item) ? `in:${item.partId}` : behind);
    }
    behind = isPart(item) ? `behind:${item.partId}` : behind;
  }
  return spots;
}

/**
 * 목차에 없는 챕터는 바로 앞 챕터를 따라가므로, 앞 챕터가 옮겨지거나 없어지면 다른 부에 보일 수 있다. `outline` 과 달리 보일
 * 챕터를 제자리에 적는다. 바로 뒤에서 그 챕터를 따르는 것은 적지 않는다. 적을 것이 없으면 `entries` 를 그대로 준다.
 */
export function listStrays(
  { titleOf, outline }: Pick<Contents, "titleOf" | "outline">,
  entries: StoredTocEntry[],
): StoredTocEntry[] {
  const order = orderOf(outline);
  const wanted = spotsOf(outline);
  const shown = spotsOf(arrange(order, listedIn(entries, titleOf)));
  const listed = new Set(entries.map(chapterIdOf));
  let kept = entries;
  let leading: string | undefined;
  for (const _id of order) {
    const spot = wanted.get(_id);
    const isStray = !listed.has(_id) && shown.get(_id) !== spot;
    if (isStray && spot !== leading && hasRoom(kept)) {
      const chapter = { _id, title: titleOf(_id) };
      kept = insertChapter(kept, [linkTo(chapter, 0, chapter.title)], {
        chapter,
        outline,
        titleOf,
      });
    }
    leading = isStray ? spot : undefined;
  }
  return kept;
}

/**
 * 지울 챕터의 항목을 뺀다. 다른 챕터를 묶던 항목은 묶는 제목으로 남는다. 챕터를 지우기 전에 부른다. `projectVersion` 은
 * 부르는 쪽이 올린다.
 */
export async function removeFromToc(ctx: Writer, chapter: Doc<"chapters">): Promise<void> {
  const contents = await readListed(ctx, chapter.projectId);
  if (contents !== null) {
    const { rest } = takeChapter(contents.entries, chapter);
    await saveWithout(ctx, chapter, contents, rest);
  }
}

const saveWithout = async (
  ctx: Writer,
  { _id, projectId }: Doc<"chapters">,
  { toc, outline, titleOf }: Contents,
  entries: StoredTocEntry[],
) =>
  await saveEntries(
    ctx,
    projectId,
    toc,
    listStrays({ titleOf, outline: withoutChapter(outline, _id) }, entries),
  );

/**
 * 나눈 챕터의 항목을 새 챕터와 나눈다(`splitChapter`). 새 챕터의 제목과 같은 항목이 없으면 원래 챕터의 항목 뒤에 새로 넣는다.
 * `projectVersion` 은 부르는 쪽이 올린다.
 */
export async function splitInToc(
  ctx: Writer,
  from: Doc<"chapters">,
  added: Doc<"chapters">,
  headings: { head: readonly string[]; tail: readonly string[] },
): Promise<void> {
  const contents = await readListed(ctx, from.projectId);
  if (contents === null) {
    return;
  }
  const { entries, isListed } = splitChapter(contents.entries, from, added, headings);
  const { titleOf } = contents;
  const split =
    isListed || !hasRoom(entries)
      ? entries
      : insertChapter(entries, [linkTo(added, 0, added.title)], {
          ...{ chapter: added, outline: outlineOf(contents, entries), titleOf },
        });
  await saveEntries(ctx, from.projectId, contents.toc, split);
}

/** 합친 챕터의 항목을 앞 챕터로 돌린다(`mergeChapter`). 챕터를 지우기 전에 부른다. `projectVersion` 은 부르는 쪽이 올린다. */
export async function mergeInToc(
  ctx: Writer,
  merged: Doc<"chapters">,
  into: Doc<"chapters">,
  headings: readonly string[],
): Promise<void> {
  const contents = await readListed(ctx, into.projectId);
  if (contents === null) {
    return;
  }
  const { entries, outline, titleOf } = contents;
  const spots = spotsOf(outline);
  const isApart = spots.get(into._id) !== spots.get(merged._id);
  const isListed = entries.some((entry) => chapterIdOf(entry) === into._id);
  // 앞 챕터가 목차에 없으면 합친 챕터의 항목을 물려받아 그 자리로 간다. 사이에 부가 있으면 먼저 제자리에 적는다.
  const placed =
    isApart && !isListed && hasRoom(entries)
      ? insertChapter(entries, [linkTo(into, 0, into.title)], { chapter: into, outline, titleOf })
      : entries;
  await saveWithout(ctx, merged, contents, mergeChapter(placed, merged, into, headings));
}
