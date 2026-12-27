import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { dropRefs, refsOf } from "../lib/assetRefs.js";
import { recordDeletions } from "../log.js";

/** 본문 하나가 1 MB 까지라 한 트랜잭션(16 MiB)에 이만큼만 지운다(ADR-0023). */
const BATCH_SIZE = 10;
/** 버전 하나에서 한 번에 지우는 참조. 참조 하나에 두 번 조회하므로 버전 10개면 약 1 000번이다(한도 4 096번). */
const REF_BATCH = 50;

/** `dueAt` 이 지난 챕터 하나의 버전, 본문, 참조를 지우고, 할 일이 남았을 수 있으면 다시 예약한다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const { db, scheduler } = ctx;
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
    const refs = await Promise.all(
      versions.map(async ({ _id }) => await refsOf(ctx, _id).take(REF_BATCH)),
    );
    await dropRefs(ctx, refs.flat());
    // 참조가 남았을 수 있는 버전은 다음 실행이 이어서 지운다. 버전이 먼저 없어지면 참조를 찾을 길이 없다.
    const emptied = versions.filter((_, index) => (refs[index]?.length ?? 0) < REF_BATCH);
    await Promise.all(
      emptied.flatMap(({ _id, bodyId }) => [
        db.delete("chapterBodies", bodyId),
        db.delete("chapterVersions", _id),
      ]),
    );
    if (versions.length < BATCH_SIZE && emptied.length === versions.length) {
      await db.delete("chapterPurges", purge._id);
    }
    recordDeletions("chapters", emptied.length);
    await scheduler.runAfter(0, internal.cleanup.chapters.run, {});
    return null;
  },
});
