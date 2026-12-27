import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { deleteFiles, FILE_BATCH, UPLOAD_GRACE_MS } from "../files.js";
import { recordDeletions } from "../log.js";

/** 올리고 등록하지 않은 파일을 지우기로 한다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<void> => {
    const abandoned = await ctx.db
      .query("files")
      .withIndex("by_state_and_upload_expires_at", (q) =>
        q.eq("state.kind", "reserved").lte("uploadExpiresAt", Date.now() - UPLOAD_GRACE_MS),
      )
      .take(FILE_BATCH);
    await deleteFiles(
      ctx,
      abandoned.map(({ _id }) => _id),
    );
    recordDeletions("abandoned", abandoned.length);
    if (abandoned.length === FILE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.cleanup.abandoned.run, {});
    }
  },
});
