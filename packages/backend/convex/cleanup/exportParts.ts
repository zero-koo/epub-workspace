import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { recordDeletions } from "../log.js";

/** 작업 마감(15분)보다 길어 진행 중인 내보내기가 읽는 조각은 지우지 않는다. */
const RETENTION_MS = 60 * 60 * 1000;
/** 조각 하나가 1 MiB 까지 갈 수 있고 지울 때 한 번 더 읽는다(ADR-0023). */
const BATCH = 5;

/** 만든 지 1시간이 지난 내보내기 조각을 지우고, 남았을 수 있으면 다시 예약한다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async ({ db, scheduler }): Promise<null> => {
    const parts = await db
      .query("exportParts")
      .withIndex("by_creation_time", (q) => q.lte("_creationTime", Date.now() - RETENTION_MS))
      .take(BATCH);
    await Promise.all(parts.map(({ _id }) => db.delete("exportParts", _id)));
    recordDeletions("exportParts", parts.length);
    if (parts.length === BATCH) {
      await scheduler.runAfter(0, internal.cleanup.exportParts.run, {});
    }
    return null;
  },
});
