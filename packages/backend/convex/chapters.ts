import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { dropRefs, findImages, refsOf, setImageRefs } from "./lib/assetRefs.js";
import { checkBody, DOC_SCHEMA_VERSION, EMPTY_BODY } from "./lib/chapterBody.js";
import { bumpProjectVersion } from "./lib/projectRevision.js";
import {
  getOwned,
  type OwnerMutationCtx,
  type OwnerQueryCtx,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

const POSITION_GAP = 1024;
/** Convex 배열이 담는 가장 많은 수. 내보내기도 이만큼까지 적는다(docs/ARCHITECTURE.md §5.1). */
const LIST_SIZE = 8192;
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

/** 빈 챕터를 책의 맨 끝에 만든다. */
export const create = ownerMutation({
  args: { projectId: v.id("projects"), title: v.string() },
  handler: async (ctx, { projectId, title }): Promise<Id<"chapters">> => {
    await getOwned(ctx, "projects", projectId);
    const last = await ctx.db
      .query("chapters")
      .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
      .order("desc")
      .first();
    const chapterId = await ctx.db.insert("chapters", {
      projectId,
      position: (last?.position ?? 0) + POSITION_GAP,
      title,
      isDraft: false,
    });
    await insertVersion(ctx, {
      projectId,
      chapterId,
      version: 1,
      doc: EMPTY_BODY,
      source: "autosave",
      savedAt: Date.now(),
    });
    await bumpProjectVersion(ctx, projectId);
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
      .take(LIST_SIZE);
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
  handler: async (ctx, edit): Promise<SaveResult> =>
    await saveBody(ctx, { ...edit, source: "autosave" }),
});

/** 작가가 직접 남기는 저장. 정리 작업이 지우지 않는다. */
export const saveManual = ownerMutation({
  args: { ...saveArgs, memo: v.optional(v.string()) },
  handler: async (ctx, edit): Promise<SaveResult> => {
    if (Array.from(edit.memo ?? "").length > MAX_MEMO_CHARACTERS) {
      throw new ConvexError({ code: "memo-too-long" });
    }
    return await saveBody(ctx, { ...edit, source: "manual" });
  },
});

export const rename = ownerMutation({
  args: { chapterId: v.id("chapters"), title: v.string() },
  handler: async (ctx, { chapterId, title }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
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
    const { projectId } = await getOwned(ctx, "chapters", chapterId);
    await ctx.db.delete("chapters", chapterId);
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
> & { doc: string };

/** 저장할 수 없는 본문이면 쓰기 전에 예외를 던진다. */
async function insertVersion(
  ctx: OwnerMutationCtx,
  { doc, ...version }: NewVersion,
): Promise<void> {
  const { projectId, chapterId, source } = version;
  const { wordCount, imageSources } = checkBody(doc);
  const images = await findImages(ctx, projectId, imageSources);
  const bodyId = await ctx.db.insert("chapterBodies", { projectId, doc });
  const versionId = await ctx.db.insert("chapterVersions", {
    ...version,
    bodyId,
    docSchemaVersion: DOC_SCHEMA_VERSION,
    wordCount,
  });
  // 정리 작업이 지우는 autosave 만 이미지를 붙잡지 않는다.
  const holderIds = source === "autosave" ? [chapterId] : [chapterId, versionId];
  await setImageRefs(ctx, { projectId, holderIds }, images);
}

async function saveBody(
  ctx: OwnerMutationCtx,
  {
    baseVersion,
    ...edit
  }: Pick<NewVersion, "chapterId" | "doc" | "source" | "memo"> & { baseVersion: number },
): Promise<SaveResult> {
  const { projectId } = await getOwned(ctx, "chapters", edit.chapterId);
  const current = await currentVersionOf(ctx, edit.chapterId);
  if (current.version !== baseVersion) {
    return { stale: true, version: current.version };
  }
  const version = current.version + 1;
  const savedAt = Date.now();
  await insertVersion(ctx, { ...edit, projectId, version, savedAt });
  await ctx.db.patch("chapterVersions", current._id, { supersededAt: savedAt });
  await bumpProjectVersion(ctx, projectId);
  return { stale: false, version };
}
