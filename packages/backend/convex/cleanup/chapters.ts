import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";

/** 본문 하나가 1 MB 까지라 한 트랜잭션(16 MiB)에 이만큼만 지운다(ADR-0023). */
const BATCH_SIZE = 10;

/** `dueAt` 이 지난 챕터 하나의 버전과 본문을 지우고, 할 일이 남았을 수 있으면 다시 예약한다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async ({ db, scheduler }): Promise<null> => {
    const purge = await db
      .query("chapterPurges")
      .withIndex("by_due_at", (q) => q.lte("dueAt", Date.now()))
      .first();
    if (purge === null) {
      return null;
    }
    const versions = await db
      .query("chapterVersions")
      .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", purge.chapterId))
      .take(BATCH_SIZE);
    await Promise.all(
      versions.flatMap(({ _id, bodyId }) => [
        db.delete("chapterBodies", bodyId),
        db.delete("chapterVersions", _id),
      ]),
    );
    if (versions.length < BATCH_SIZE) {
      await db.delete("chapterPurges", purge._id);
    }
    await scheduler.runAfter(0, internal.cleanup.chapters.run, {});
    return null;
  },
});
