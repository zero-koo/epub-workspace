import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { recordDeletions } from "../log.js";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** 결과 하나가 1 MiB 까지 갈 수 있고 지울 때 한 번 더 읽는다. 한 트랜잭션은 16 MiB 까지 읽는다(ADR-0023). */
const BATCH = 5;

/** 30일 지난 검증 캐시를 지운다(docs/ARCHITECTURE.md §5.7). 남으면 스스로 다시 예약한다. */
export const run = internalMutation({
  args: {},
  handler: async ({ db, scheduler }): Promise<null> => {
    const expired = await db
      .query("validationResults")
      .withIndex("by_ran_at", (q) => q.lt("ranAt", Date.now() - RETENTION_MS))
      .take(BATCH);
    await Promise.all(expired.map(({ _id }) => db.delete("validationResults", _id)));
    recordDeletions("validation", expired.length);
    if (expired.length === BATCH) {
      await scheduler.runAfter(0, internal.cleanup.validation.run, {});
    }
    return null;
  },
});
