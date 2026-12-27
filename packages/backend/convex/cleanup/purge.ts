/** 영구 삭제(docs/ARCHITECTURE.md §5.7, ADR-0023). 프로젝트에 딸린 행을 통째로 지우는 곳은 여기 하나다. */

import { v } from "convex/values";
import { internal } from "../_generated/api.js";
import type { Doc, Id, TableNames } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";
import { internalMutation } from "../_generated/server.js";
import { deleteFiles } from "../files.js";
import { dropRefs } from "../lib/assetRefs.js";
import { recordDeletions } from "../log.js";

/** 본문 하나가 1 MB 까지라 한 트랜잭션(읽기 16 MiB)에 이만큼만 지운다. 본문은 읽지 않고 id 로 지운다(ADR-0023). */
const VERSION_BATCH = 10;
/**
 * 문서 하나가 1 MiB 까지 갈 수 있는 테이블에서 한 번에 지우는 수. Convex 는 읽은 문서를 지울 때 읽기로 한 번 더
 * 세므로 본문의 절반이다.
 */
const LARGE_BATCH = 5;
/** 나머지 테이블에서 한 번에 지우는 수. 하나에 네 번쯤 조회하므로 한도 4 096번 안에 든다. */
const SMALL_BATCH = 200;

type ProjectTable = {
  [Table in TableNames]: "projectId" extends keyof Doc<Table> ? Table : never;
}[TableNames];

async function deleteRows<Table extends TableNames>(
  { db }: Pick<MutationCtx, "db">,
  table: Table,
  rows: readonly Doc<Table>[],
): Promise<number> {
  await Promise.all(rows.map(({ _id }) => db.delete(table, _id)));
  return rows.length;
}

/**
 * 테이블마다 한 묶음을 지우고 지운 수를 돌려주는 법. 적은 순서대로 비운다. 테이블을 빠뜨리면 타입 검사가 막는다.
 *
 * 앞의 테이블이 다 비어야 다음으로 간다. 참조를 에셋 뒤에 지워 곧 지울 에셋에 고아 표시를 하지 않는다.
 */
const emptyTable: Record<
  Exclude<ProjectTable, "files">,
  (ctx: MutationCtx, projectId: Id<"projects">) => Promise<number>
> = {
  // 본문을 함께 지운다. 본문만 먼저 없어지면 겹쳐 도는 챕터 정리가 예외로 멈춘다.
  chapterVersions: async (ctx, projectId) => {
    const versions = await ctx.db
      .query("chapterVersions")
      .withIndex("by_project_and_superseded_at", (q) => q.eq("projectId", projectId))
      .take(VERSION_BATCH);
    await Promise.all(versions.map(({ bodyId }) => ctx.db.delete("chapterBodies", bodyId)));
    return await deleteRows(ctx, "chapterVersions", versions);
  },
  chapterBodies: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "chapterBodies",
      await ctx.db
        .query("chapterBodies")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  chapterPurges: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "chapterPurges",
      await ctx.db
        .query("chapterPurges")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(SMALL_BATCH),
    ),
  chapters: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "chapters",
      await ctx.db
        .query("chapters")
        .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  tocs: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "tocs",
      await ctx.db
        .query("tocs")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  assets: async (ctx, projectId) => {
    const assets = await ctx.db
      .query("assets")
      .withIndex("by_project_and_kind", (q) => q.eq("projectId", projectId))
      .take(SMALL_BATCH);
    await deleteFiles(
      ctx,
      assets.map(({ fileId }) => fileId),
    );
    return await deleteRows(ctx, "assets", assets);
  },
  assetRefs: async (ctx, projectId) => {
    const refs = await ctx.db
      .query("assetRefs")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(SMALL_BATCH);
    await dropRefs(ctx, refs);
    return refs.length;
  },
  exportParts: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "exportParts",
      await ctx.db
        .query("exportParts")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  exports: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "exports",
      await ctx.db
        .query("exports")
        .withIndex("by_project_and_status", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  imports: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "imports",
      await ctx.db
        .query("imports")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(LARGE_BATCH),
    ),
  validationRuns: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "validationRuns",
      await ctx.db
        .query("validationRuns")
        .withIndex("by_project_and_date", (q) => q.eq("projectId", projectId))
        .take(SMALL_BATCH),
    ),
  projectRevisions: async (ctx, projectId) =>
    await deleteRows(
      ctx,
      "projectRevisions",
      await ctx.db
        .query("projectRevisions")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .take(SMALL_BATCH),
    ),
};

/** 영구 삭제를 시작한다. 되돌릴 수 없다. 누가 왜 지웠는지는 부르는 쪽이 같은 mutation 에서 감사 로그에 적는다. */
export async function startPurge(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  await ctx.db.patch("projects", projectId, { lifecycle: { state: "purging" } });
  await ctx.scheduler.runAfter(0, internal.cleanup.purge.purgeProject, { projectId });
}

/** 도중에 멈췄거나 파일이 지워지기를 기다리던 영구 삭제를 모두 이어서 한다. */
export const run = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }): Promise<null> => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("projects")
      .withIndex("by_state_and_deleted_at", (q) => q.eq("lifecycle.state", "purging"))
      .paginate({ cursor: cursor ?? null, numItems: LARGE_BATCH });
    await Promise.all(
      page.map(({ _id: projectId }) =>
        ctx.scheduler.runAfter(0, internal.cleanup.purge.purgeProject, { projectId }),
      ),
    );
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.cleanup.purge.run, { cursor: continueCursor });
    }
    return null;
  },
});

/**
 * `purging` 프로젝트 하나에서 한 묶음을 지우고, 남으면 스스로 다시 예약한다.
 *
 * 매번 첫 테이블부터 다시 본다. 프로젝트 행을 지우는 트랜잭션이 남은 행이 없는 것까지 확인하므로, 도는 동안 늦게 생긴
 * 행도 남지 않는다. Blob 에서 지울 파일이 있으면 프로젝트 행을 남기고 멈춘다. 다음 `run` 이 마저 지운다.
 */
export const purgeProject = internalMutation({
  args: { projectId: v.id("projects"), filesCursor: v.optional(v.string()) },
  handler: async (ctx, { projectId, filesCursor }): Promise<null> => {
    const project = await ctx.db.get("projects", projectId);
    if (project?.lifecycle.state !== "purging") {
      return null;
    }
    for (const deleteBatch of Object.values(emptyTable)) {
      // biome-ignore lint/performance/noAwaitInLoops: 앞의 테이블이 비었을 때만 다음 테이블을 지운다
      const deleted = await deleteBatch(ctx, projectId);
      if (deleted > 0) {
        recordDeletions("purge", deleted);
        await ctx.scheduler.runAfter(0, internal.cleanup.purge.purgeProject, { projectId });
        return null;
      }
    }

    const { page, isDone, continueCursor } = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .paginate({ cursor: filesCursor ?? null, numItems: SMALL_BATCH });
    await deleteFiles(
      ctx,
      page.map(({ _id }) => _id),
    );
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.cleanup.purge.purgeProject, {
        projectId,
        filesCursor: continueCursor,
      });
    } else if (page.length === 0 && filesCursor === undefined) {
      await ctx.db.delete("projects", projectId);
      recordDeletions("purge", 1);
    }
    return null;
  },
});
