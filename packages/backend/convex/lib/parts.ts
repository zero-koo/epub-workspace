/** 챕터와 부를 옮긴다. 챕터의 순서와 목차를 함께 고친다(docs/ARCHITECTURE.md §5.1). `projectVersion` 은 부르는 쪽이 올린다. */

import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";
import { reorder } from "./chapterOrder.js";
import {
  type Anchor,
  chaptersIn,
  endOfBook,
  endOfPart,
  isPart,
  isSameOutline,
  type Outline,
  orderOf,
  type Place,
  partOf,
  placeChapter,
  placePart,
  withoutChapter,
} from "./outline.js";
import { type Contents, getToc, outlineOf, readContents, saveEntries } from "./toc.js";
import {
  addPart,
  chapterIdOf,
  dissolvePart,
  insertChapter,
  linkTo,
  listedIn,
  movePart,
  parentOf,
  renamePart,
  type StoredTocEntry,
  startPart,
  takeChapter,
} from "./tocEntries.js";

type Writer = Pick<MutationCtx, "db">;
type Chapter = Doc<"chapters">;

const notFound = () => new ConvexError({ code: "not-found" });

/** 짜임이 `next` 가 되도록 순서를 고친다. 이미 그대로면 `null` 을, 아니면 순서를 고친 뒤의 내용을 준다. */
async function rearrange(
  ctx: Writer,
  contents: Contents,
  next: Outline | null,
): Promise<Contents | null> {
  if (next === null) {
    throw notFound();
  }
  if (isSameOutline(next, contents.outline)) {
    return null;
  }
  const order = orderOf(next);
  await reorder(ctx, contents.chapters, order);
  const byId = new Map(contents.chapters.map((chapter) => [chapter._id, chapter]));
  return { ...contents, outline: next, chapters: order.flatMap((id) => byId.get(id) ?? []) };
}

/** 목차가 있는 책의 챕터를 `placeIn` 이 준 자리로 옮긴다. 이미 그 자리면 `false` 다. */
export async function moveChapterTo(
  ctx: Writer,
  chapter: Chapter,
  placeIn: (outline: Outline) => Place,
): Promise<boolean> {
  const { projectId } = chapter;
  const contents = await readContents(ctx, projectId);
  const { entries, outline } = contents;
  const moved = await rearrange(
    ctx,
    contents,
    placeChapter(outline, chapter._id, placeIn(outline)),
  );
  if (moved === null) {
    return false;
  }
  // 목차에 없던 챕터가 그대로도 그 자리에 보이면 가져온 목차를 건드리지 않는다.
  const isShown =
    !isListed(entries, chapter._id) && isSameOutline(outlineOf(moved, entries), moved.outline);
  if (!isShown) {
    await saveEntries(ctx, projectId, contents.toc, relist(moved, chapter));
  }
  return true;
}

const isListed = (entries: readonly StoredTocEntry[], chapterId: Id<"chapters">) =>
  entries.some((entry) => chapterIdOf(entry) === chapterId);

/** 챕터의 항목을 짜임에서 챕터가 있는 자리로 옮긴다. 목차에 없던 챕터면 새로 적는다. */
function relist({ entries, outline, titleOf }: Contents, chapter: Chapter): StoredTocEntry[] {
  const { own, rest } = takeChapter(entries, chapter);
  return insertChapter(rest, own.length > 0 ? own : [linkTo(chapter, 0, chapter.title)], {
    ...{ chapter, outline, titleOf, parent: parentOf(entries, chapter._id) },
  });
}

/**
 * 부를 모르는 편집기가 `after` 뒤로 옮길 때의 자리. 앞 챕터의 부에 들어간다. 다만 그 자리가 원래 부 밖이고 바로 다음 챕터가
 * 원래 부에 있으면 그 부의 맨 앞에 남는다.
 */
export function placeBehind(
  outline: Outline,
  chapterId: Id<"chapters">,
  after: Id<"chapters"> | null,
): Place {
  const order = orderOf(outline).filter((id) => id !== chapterId);
  const next = order[after === null ? 0 : order.indexOf(after) + 1];
  const own = partOf(outline, chapterId);
  const target = after === null ? undefined : partOf(outline, after);
  if (own && own !== target && next !== undefined && own.chapterIds.includes(next)) {
    return { partId: own.partId, after: null };
  }
  return { partId: target?.partId ?? null, after: after && { chapterId: after } };
}

/**
 * 책의 맨 끝에 만든 챕터를 부의 끝으로, `null` 이면 부 밖으로 옮긴다. 그 사이에 부가 없어졌으면 책의 맨 끝, 부 밖이다.
 */
export async function moveToEndOf(
  ctx: Writer,
  chapter: Chapter,
  partId: string | null,
): Promise<void> {
  if ((await getToc(ctx, chapter.projectId)) === null) {
    return;
  }
  await moveChapterTo(ctx, chapter, (outline) => {
    const others = withoutChapter(outline, chapter._id);
    const part = others.filter(isPart).find((each) => each.partId === partId);
    return part ? endOfPart(part) : endOfBook(others);
  });
}

/** 복원한 챕터가 들어갈 부. */
export async function partIdOf(ctx: Writer, chapter: Chapter): Promise<string | null> {
  if ((await getToc(ctx, chapter.projectId)) === null) {
    return null;
  }
  const { outline } = await readContents(ctx, chapter.projectId);
  return partOf(outline, chapter._id)?.partId ?? null;
}

/** 부를 만든다. `from` 이 있으면 그 챕터부터 부의 끝이나 다음 부 앞까지를 담고, 없으면 책의 맨 끝에 빈 부를 둔다. */
export async function createPart(
  ctx: Writer,
  projectId: Id<"projects">,
  title: string,
  from: Chapter | null,
): Promise<string> {
  const contents = await readContents(ctx, projectId);
  const part = { partId: crypto.randomUUID(), title };
  const entries = from === null ? addPart(contents.entries, part) : startAt(contents, from, part);
  await saveEntries(ctx, projectId, contents.toc, entries);
  return part.partId;
}

function startAt(
  contents: Contents,
  from: Chapter,
  part: { partId: string; title: string },
): StoredTocEntry[] {
  const { outline, titleOf } = contents;
  const within = partOf(outline, from._id);
  const listed = listedIn(contents.entries, titleOf);
  const isInPlace = listed.some(
    (item) =>
      chaptersIn(item).includes(from._id) &&
      (isPart(item) ? item.partId : undefined) === within?.partId,
  );
  // 목차에 없거나 목차에서는 다른 부에 있는 챕터는 먼저 보이는 자리에 적는다.
  const entries = isInPlace ? contents.entries : relist(contents, from);
  return startPart(entries, from._id, { part, within, titleOf });
}

/** 부의 항목을 고친다. 그런 부가 없으면 `not-found` 다. */
async function editPart(
  ctx: Writer,
  projectId: Id<"projects">,
  partId: string,
  edit: (contents: Contents) => Promise<StoredTocEntry[] | null> | StoredTocEntry[],
): Promise<boolean> {
  const contents = await readContents(ctx, projectId);
  if (!contents.entries.some((entry) => entry.partId === partId)) {
    throw notFound();
  }
  const edited = await edit(contents);
  if (edited !== null) {
    await saveEntries(ctx, projectId, contents.toc, edited);
  }
  return edited !== null;
}

export const renamePartTo = async (
  ctx: Writer,
  projectId: Id<"projects">,
  partId: string,
  title: string,
): Promise<boolean> =>
  await editPart(ctx, projectId, partId, ({ entries }) => renamePart(entries, partId, title));

/** 부를 챕터째 옮긴다. 이미 그 자리면 `false` 다. */
export const movePartTo = async (
  ctx: Writer,
  projectId: Id<"projects">,
  partId: string,
  after: Anchor | null,
): Promise<boolean> =>
  await editPart(ctx, projectId, partId, async (contents) => {
    const moved = await rearrange(ctx, contents, placePart(contents.outline, partId, after));
    return moved && movePart(contents.entries, partId, moved.outline);
  });

/** 부만 없앤다. 챕터는 그 자리에 남는다. */
export const removePart = async (
  ctx: Writer,
  projectId: Id<"projects">,
  partId: string,
): Promise<boolean> =>
  await editPart(ctx, projectId, partId, ({ entries }) => dissolvePart(entries, partId));
