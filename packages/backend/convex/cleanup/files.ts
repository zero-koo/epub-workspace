import { v } from "convex/values";
import { internal } from "../_generated/api.js";
import { env, internalAction, internalMutation } from "../_generated/server.js";
import { claimDeletions, FILE_BATCH, settleDeletions } from "../files.js";
import { record, recordDeletions } from "../log.js";

/** 이만큼 넘게 실패하면 오류로 알린다(ADR-0023). */
const STUCK_ATTEMPTS = 10;

/** 값이 무엇이든 있으면 멈춘다. 잘못 적었을 때 지우지 않는 쪽이 안전하다. */
const isPaused = () => (env.FILE_DELETION_PAUSED ?? "") !== "";

/** 시각이 된 `deleting` 파일을 Blob 에서 지운다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (isPaused()) {
      return;
    }
    const files = await claimDeletions(ctx);
    if (files.length > 0) {
      await ctx.scheduler.runAfter(0, internal.cleanup.files.erase, { files });
    }
    if (files.length === FILE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.cleanup.files.run, {});
    }
  },
});

export const erase = internalAction({
  args: { files: v.array(v.object({ fileId: v.id("files"), pathname: v.string() })) },
  handler: async (ctx, { files }): Promise<void> => {
    // 잡은 뒤에 멈췄을 수 있다. 백업을 복원하는 중이면 되살아난 행의 파일을 지우게 된다.
    if (isPaused()) {
      return;
    }
    const pathnames = files.map(({ pathname }) => pathname);
    let deleted: boolean[];
    try {
      deleted = await ctx.runAction(internal.blobStore.del, { pathnames });
    } catch {
      deleted = [];
    }
    await ctx.runMutation(internal.cleanup.files.settle, {
      results: files.map(({ fileId }, index) => ({ fileId, isDeleted: deleted[index] ?? false })),
    });
  },
});

export const settle = internalMutation({
  args: { results: v.array(v.object({ fileId: v.id("files"), isDeleted: v.boolean() })) },
  handler: async (ctx, { results }): Promise<void> => {
    const { deleted, failedAttempts } = await settleDeletions(ctx, results);
    recordDeletions("files", deleted);
    const stuck = failedAttempts.filter((attempts) => attempts > STUCK_ATTEMPTS);
    if (failedAttempts.length > 0) {
      record({ event: "files.delete_retries", files: failedAttempts.length });
    }
    if (stuck.length > 0) {
      record({ event: "files.delete_stuck", files: stuck.length });
    }
  },
});
