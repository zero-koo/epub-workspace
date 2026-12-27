import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { writeAudit } from "../audit.js";
import { recordDeletions } from "../log.js";
import { startPurge } from "./purge.js";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** 프로젝트 하나가 1 MiB 까지 갈 수 있고 고칠 때 한 번 더 읽는다. 한 트랜잭션은 16 MiB 까지 읽는다. */
const BATCH = 5;

/** 30일 지난 휴지통 프로젝트를 `purging` 으로 바꾼다(docs/ARCHITECTURE.md §5.7). 남으면 스스로 다시 예약한다. */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const expired = await ctx.db
      .query("projects")
      .withIndex("by_state_and_deleted_at", (q) =>
        q.eq("lifecycle.state", "trashed").lte("lifecycle.deletedAt", Date.now() - RETENTION_MS),
      )
      .take(BATCH);
    await Promise.all(
      expired.map(async (project) => {
        await startPurge(ctx, project._id);
        await writeAudit(ctx, {
          actor: "system",
          action: "hard-delete",
          notes: "retention-expired",
          project,
        });
      }),
    );
    recordDeletions("trash", expired.length);
    if (expired.length === BATCH) {
      await ctx.scheduler.runAfter(0, internal.cleanup.trash.run, {});
    }
    return null;
  },
});
