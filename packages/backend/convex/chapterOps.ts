/** 챕터 순서와 버전 기록(docs/ARCHITECTURE.md §4). */

import { type PaginationResult, paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { addChapter, type Inserted, type SaveResult, saveBody } from "./chapters.js";
import { migrateBody } from "./lib/chapterBody.js";
import { moveChapter } from "./lib/chapterOrder.js";
import { bumpProjectVersion } from "./lib/projectRevision.js";
import { moveInToc } from "./lib/toc.js";
import { getOwned, type OwnerQueryCtx, ownerMutation, ownerQuery } from "./owner.js";

/** 챕터를 `after` 바로 뒤로, `null` 이면 책의 맨 앞으로 옮긴다. */
export const move = ownerMutation({
  args: { chapterId: v.id("chapters"), after: v.union(v.id("chapters"), v.null()) },
  handler: async (ctx, { chapterId, after }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    const previous = after && (await getOwned(ctx, "chapters", after));
    if (previous !== null && previous.projectId !== chapter.projectId) {
      throw new ConvexError({ code: "not-found" });
    }
    const moved = await moveChapter(ctx, chapter, previous);
    if (moved !== null) {
      await moveInToc(ctx, moved);
      await bumpProjectVersion(ctx, moved.projectId);
    }
    return null;
  },
});

/** 최신 버전부터 한 쪽씩 준다. 본문은 읽지 않는다. `supersededAt` 이 없는 것이 현재 본문이다. */
export const listVersions = ownerQuery({
  args: { chapterId: v.id("chapters"), paginationOpts: paginationOptsValidator },
  handler: async (
    ctx,
    { chapterId, paginationOpts },
  ): Promise<PaginationResult<Doc<"chapterVersions">>> => {
    await getOwned(ctx, "chapters", chapterId);
    return await ctx.db
      .query("chapterVersions")
      .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", chapterId))
      .order("desc")
      .paginate(paginationOpts);
  },
});

/** 미리보기에 쓰는 옛 본문. */
export const getVersionBody = ownerQuery({
  args: { versionId: v.id("chapterVersions") },
  handler: async (ctx, { versionId }): Promise<{ doc: string; docSchemaVersion: number }> => {
    const { doc, docSchemaVersion } = await readVersion(ctx, versionId);
    return { doc, docSchemaVersion };
  },
});

/**
 * 현재로 복원. `stale` 이면 아무것도 쓰지 않았다. 밀려나는 본문은 지워지지 않는 기록으로 남는다.
 */
export const restore = ownerMutation({
  args: { versionId: v.id("chapterVersions"), baseVersion: v.number() },
  handler: async (ctx, { versionId, baseVersion }): Promise<SaveResult & Inserted> => {
    const { chapter, ...body } = await readVersion(ctx, versionId);
    return await saveBody(ctx, {
      ...{ chapterId: chapter._id, baseVersion, source: "manual" },
      ...{ doc: migrateBody(body), dropsMissingImages: true, keepsReplacedAs: "manual" },
    });
  },
});

/** 새 챕터로 복원. 제목과 초안 표시는 원래 챕터의 것이다. */
export const restoreAsNew = ownerMutation({
  args: { versionId: v.id("chapterVersions") },
  handler: async (ctx, { versionId }): Promise<Inserted & { chapterId: Id<"chapters"> }> => {
    const { chapter, ...body } = await readVersion(ctx, versionId);
    const { projectId, title, isDraft } = chapter;
    return await addChapter(
      ctx,
      { projectId, title, isDraft },
      { doc: migrateBody(body), source: "manual", dropsMissingImages: true },
    );
  },
});

/** 지운 챕터의 버전은 정리될 때까지 남지만 없는 것과 같다. */
async function readVersion(ctx: OwnerQueryCtx, versionId: Id<"chapterVersions">) {
  const { chapterId, bodyId, docSchemaVersion } = await getOwned(ctx, "chapterVersions", versionId);
  const chapter = await getOwned(ctx, "chapters", chapterId);
  const { doc } = await getOwned(ctx, "chapterBodies", bodyId);
  return { chapter, doc, docSchemaVersion };
}
