import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { deleteFiles, FILE_BATCH } from "../files.js";
import { isShown } from "../lib/assetRefs.js";
import { recordDeletions } from "../log.js";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 30일 지난 고아 이미지를 지운다(docs/ARCHITECTURE.md §5.7). 남으면 스스로 다시 예약한다. */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const expired = await ctx.db
      .query("assets")
      .withIndex("by_orphaned_at", (q) =>
        // 아래 끝이 없으면 `orphanedAt` 이 없는 에셋, 곧 쓰이는 이미지와 폰트와 EPUB 이 모두 걸린다.
        q.gte("orphanedAt", 0).lte("orphanedAt", Date.now() - RETENTION_MS),
      )
      .take(FILE_BATCH);
    const deleted = await Promise.all(
      expired.map(async ({ _id, fileId }) => {
        // 지운 파일은 되살릴 수 없다. 색인이 어긋났으면 `orphanedAt` 이 아니라 참조를 믿는다.
        if (await isShown(ctx, _id)) {
          await ctx.db.patch("assets", _id, { orphanedAt: undefined });
          return [];
        }
        await ctx.db.delete("assets", _id);
        return [fileId];
      }),
    );
    await deleteFiles(ctx, deleted.flat());
    recordDeletions("orphans", deleted.flat().length);
    if (expired.length === FILE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.cleanup.orphans.run, {});
    }
    return null;
  },
});
