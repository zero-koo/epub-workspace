import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import {
  dropRefs,
  findImages,
  imageNotFound,
  keepBodyRefs,
  refsOf,
  setBodyRefs,
} from "./lib/assetRefs.js";
import { checkChapterTitle } from "./lib/bookFields.js";
import { checkBody, dropImages, EMPTY_BODY } from "./lib/chapterBody.js";
import { lastPosition } from "./lib/chapterOrder.js";
import { bumpProjectVersion } from "./lib/projectRevision.js";
import { addToToc, removeFromToc } from "./lib/toc.js";
import { record } from "./log.js";
import {
  getOwned,
  type OwnerMutationCtx,
  type OwnerQueryCtx,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

/** Convex 배열이 담는 가장 많은 수. 목록이 이만큼만 읽으므로 넘으면 보이지 않는 챕터가 생긴다. 내보내기도 이만큼까지 적는다(docs/ARCHITECTURE.md §5.1). */
export const MAX_CHAPTERS = 8192;
/** 진행 중인 내보내기가 지운 챕터의 본문을 읽을 수 있는 시간(docs/ARCHITECTURE.md §5.7). */
const PURGE_DELAY = 60 * 60 * 1000;

/**
 * 수동 저장의 메모 상한(docs/REQUIREMENTS.md §7.1). 메모가 크면 본문 10개를 지우는 정리 작업이 읽기 한도를 넘어, 다른
 * 작가의 챕터까지 정리가 멈춘다.
 */
const MAX_MEMO_CHARACTERS = 500;

/** `stale` 이면 아무것도 쓰지 않았고, `version` 은 먼저 저장된 현재 버전이다. */
export interface SaveResult {
  stale: boolean;
  version: number;
}

/** 챕터를 책의 맨 끝에 만든다. `doc` 은 첫 본문이고, 없으면 빈 챕터다. 저장할 수 없는 본문이면 챕터도 만들지 않는다. */
export const create = ownerMutation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
    isDraft: v.optional(v.boolean()),
    doc: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, title, isDraft = false, doc }): Promise<Id<"chapters">> => {
    await getOwned(ctx, "projects", projectId);
    checkChapterTitle(title);
    const { chapterId } = await addChapter(
      ctx,
      { projectId, title, isDraft },
      doc === undefined ? { doc: EMPTY_BODY, source: "autosave" } : { doc, source: "manual" },
    );
    return chapterId;
  },
});

/** 책의 순서대로 준다. 본문은 읽지 않는다. */
export const list = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<Doc<"chapters">[]> => {
    await getOwned(ctx, "projects", projectId);
    return await ctx.db
      .query("chapters")
      .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
      .take(MAX_CHAPTERS);
  },
});

/** 편집기가 챕터를 열 때 한 번 읽는다. 그 뒤에는 `currentVersion` 만 구독한다. */
export const getBody = ownerQuery({
  args: { chapterId: v.id("chapters") },
  handler: async (
    ctx,
    { chapterId },
  ): Promise<{ doc: string; docSchemaVersion: number; version: number }> => {
    await getOwned(ctx, "chapters", chapterId);
    const { bodyId, docSchemaVersion, version } = await currentVersionOf(ctx, chapterId);
    const { doc } = await getOwned(ctx, "chapterBodies", bodyId);
    return { doc, docSchemaVersion, version };
  },
});

export const currentVersion = ownerQuery({
  args: { chapterId: v.id("chapters") },
  handler: async (ctx, { chapterId }): Promise<number> => {
    await getOwned(ctx, "chapters", chapterId);
    return (await currentVersionOf(ctx, chapterId)).version;
  },
});

const saveArgs = { chapterId: v.id("chapters"), doc: v.string(), baseVersion: v.number() };

/** 자동 저장. */
export const save = ownerMutation({
  args: saveArgs,
  handler: async (ctx, edit): Promise<SaveResult> => {
    const { stale, version } = await saveBody(ctx, { ...edit, source: "autosave" });
    return { stale, version };
  },
});

/** 작가가 직접 남기는 저장. 정리 작업이 지우지 않는다. `keepsReplaced` 를 켜면 밀려나는 자동 저장도 지우지 않는다. */
export const saveManual = ownerMutation({
  args: {
    ...saveArgs,
    memo: v.optional(v.string()),
    keepsReplaced: v.optional(v.boolean()),
  },
  handler: async (ctx, { keepsReplaced, ...edit }): Promise<SaveResult> => {
    if (Array.from(edit.memo ?? "").length > MAX_MEMO_CHARACTERS) {
      throw new ConvexError({ code: "memo-too-long" });
    }
    const { stale, version } = await saveBody(ctx, {
      ...{ ...edit, source: "manual" },
      ...(keepsReplaced && { keepsReplacedAs: "manual" }),
    });
    return { stale, version };
  },
});

export const rename = ownerMutation({
  args: { chapterId: v.id("chapters"), title: v.string() },
  handler: async (ctx, { chapterId, title }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    checkChapterTitle(title);
    if (chapter.title !== title) {
      await ctx.db.patch("chapters", chapterId, { title });
      await bumpProjectVersion(ctx, chapter.projectId);
    }
    return null;
  },
});

export const setDraft = ownerMutation({
  args: { chapterId: v.id("chapters"), isDraft: v.boolean() },
  handler: async (ctx, { chapterId, isDraft }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    if (chapter.isDraft !== isDraft) {
      await ctx.db.patch("chapters", chapterId, { isDraft });
      await bumpProjectVersion(ctx, chapter.projectId);
    }
    return null;
  },
});

/** 버전과 본문, 버전이 가진 참조는 `cleanup/chapters.ts` 가 나중에 지운다. */
export const remove = ownerMutation({
  args: { chapterId: v.id("chapters") },
  handler: async (ctx, { chapterId }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    const { projectId } = chapter;
    await ctx.db.delete("chapters", chapterId);
    await removeFromToc(ctx, chapter);
    await dropRefs(ctx, await refsOf(ctx, chapterId).collect());
    await ctx.db.insert("chapterPurges", { projectId, chapterId, dueAt: Date.now() + PURGE_DELAY });
    await bumpProjectVersion(ctx, projectId);
    return null;
  },
});

async function currentVersionOf(
  { db }: Pick<OwnerQueryCtx, "db">,
  chapterId: Id<"chapters">,
): Promise<Doc<"chapterVersions">> {
  const latest = await db
    .query("chapterVersions")
    .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", chapterId))
    .order("desc")
    .first();
  if (latest === null) {
    throw new Error(`버전이 없는 챕터: ${chapterId}`);
  }
  return latest;
}

type NewVersion = Pick<
  Doc<"chapterVersions">,
  "projectId" | "chapterId" | "version" | "source" | "memo" | "savedAt"
> & {
  doc: string;
  /** 켜면 없는 이미지를 빼고 저장하고, 아니면 거절한다. 옛 본문을 되살릴 때만 켠다. */
  dropsMissingImages?: boolean;
};

/** `omittedImages` 는 없어서 뺀 이미지의 수다. */
export interface Inserted {
  omittedImages: number;
}

/** 저장할 수 없는 본문이면 쓰기 전에 예외를 던진다. `images` 는 본문이 보이는 이미지의 수다. */
export async function insertVersion(
  ctx: Pick<OwnerMutationCtx, "db">,
  { doc: received, dropsMissingImages = false, ...version }: NewVersion,
): Promise<Inserted & { images: number }> {
  const { projectId } = version;
  const checked = checkBody(received);
  const { images, missing } = await findImages(ctx, projectId, checked.imageSources);
  if (missing.size > 0 && !dropsMissingImages) {
    throw imageNotFound(missing);
  }
  const { doc, docSchemaVersion, wordCount } =
    missing.size > 0 ? checkBody(dropImages(checked.doc, missing)) : checked;
  const bodyId = await ctx.db.insert("chapterBodies", { projectId, doc });
  const versionId = await ctx.db.insert("chapterVersions", {
    ...version,
    bodyId,
    docSchemaVersion,
    wordCount,
  });
  await setBodyRefs(ctx, { ...version, _id: versionId }, images);
  return { omittedImages: missing.size, images: images.length };
}

/** 책의 맨 끝에 챕터를 만들고 `projectVersion` 을 올린다. 제목은 부르는 쪽이 확인한다. */
export async function addChapter(
  ctx: OwnerMutationCtx,
  chapter: Pick<Doc<"chapters">, "projectId" | "title" | "isDraft">,
  body: Pick<NewVersion, "doc" | "source" | "dropsMissingImages">,
): Promise<Inserted & { chapterId: Id<"chapters"> }> {
  const { projectId } = chapter;
  const position = await lastPosition(ctx, projectId);
  const chapterId = await ctx.db.insert("chapters", { ...chapter, position });
  const savedAt = Date.now();
  const { omittedImages } = await insertVersion(ctx, {
    ...body,
    ...{ projectId, chapterId, version: 1, savedAt },
  });
  await addToToc(ctx, { _id: chapterId, projectId, position });
  await bumpProjectVersion(ctx, projectId);
  return { omittedImages, chapterId };
}

type Edit = Omit<NewVersion, "projectId" | "version" | "savedAt"> & {
  baseVersion: number;
  /** 밀려나는 자동 저장을 이 출처로 바꾼다. 그대로 두면 한 시간 뒤부터 정리 작업이 지울 수 있다. */
  keepsReplacedAs?: "manual" | "pre-replace";
};

export async function saveBody(
  ctx: OwnerMutationCtx,
  { baseVersion, keepsReplacedAs, ...edit }: Edit,
): Promise<SaveResult & Inserted> {
  const { projectId } = await getOwned(ctx, "chapters", edit.chapterId);
  const current = await currentVersionOf(ctx, edit.chapterId);
  if (current.version !== baseVersion) {
    record({ event: "chapter.save_stale", userId: ctx.owner._id, projectId });
    return { stale: true, version: current.version, omittedImages: 0 };
  }
  const keptAs = current.source === "autosave" ? keepsReplacedAs : undefined;
  if (keptAs !== undefined) {
    // 새 본문이 챕터의 참조를 바꾸기 전에 옮긴다.
    await keepBodyRefs(ctx, current);
  }
  const version = current.version + 1;
  const savedAt = Date.now();
  const { omittedImages } = await insertVersion(ctx, { ...edit, projectId, version, savedAt });
  await ctx.db.patch("chapterVersions", current._id, {
    supersededAt: savedAt,
    ...(keptAs !== undefined && { source: keptAs }),
  });
  await bumpProjectVersion(ctx, projectId);
  return { omittedImages, stale: false, version };
}
