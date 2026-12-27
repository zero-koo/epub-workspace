import { v } from "convex/values";
import { internal } from "../_generated/api.js";
import type { Doc } from "../_generated/dataModel.js";
import { internalMutation, type MutationCtx } from "../_generated/server.js";
import { recordDeletions } from "../log.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** 밀려난 지 이만큼이 안 된 버전은 보지 않는다. 진행 중인 내보내기가 읽고 있을 수 있다(ADR-0023). */
const KEEP_ALL = HOUR;
/** 나이가 `maxAge` 까지인 버전은 `bucket` 마다 하나를 남긴다(docs/REQUIREMENTS.md §5.5). 더 오래되면 지운다. */
const TIERS = [
  { maxAge: DAY, bucket: HOUR },
  { maxAge: 7 * DAY, bucket: DAY },
];

/** 한 번에 보는 버전. 하나에 두 번까지 읽으므로 한도 4 096번 안에 든다. */
const PAGE = 100;
/** 본문 하나가 1 MB 까지라 한 트랜잭션(16 MiB)에 이만큼만 지운다. 본문은 읽지 않고 id 로 지운다(ADR-0023). */
const DELETE_BATCH = 10;

/** 단계별 보존을 벗어난 자동 저장을 본문과 함께 지우고, 볼 것이 남으면 스스로 다시 예약한다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {
    /** 이어서 할 자리. 커서는 같은 범위의 쿼리에만 쓸 수 있어 `now` 를 처음 값으로 고정한다. */
    resume: v.optional(v.object({ now: v.number(), cursor: v.union(v.string(), v.null()) })),
  },
  handler: async (ctx, { resume }): Promise<null> => {
    const { now, cursor } = resume ?? { now: Date.now(), cursor: null };
    const { page, isDone, continueCursor } = await ctx.db
      .query("chapterVersions")
      .withIndex("by_source_and_superseded_at", (q) =>
        // 아래 끝이 없으면 `supersededAt` 이 없는 현재 버전이 모두 걸린다.
        q
          .eq("source", "autosave")
          .gte("supersededAt", 0)
          .lte("supersededAt", now - KEEP_ALL),
      )
      .paginate({ cursor, numItems: PAGE });
    const checked = await Promise.all(
      page.map(async (version) => ((await isKept(ctx, version, now)) ? [] : [version])),
    );
    const expired = checked.flat();
    const deleted = expired.slice(0, DELETE_BATCH);
    await Promise.all(
      deleted.flatMap(({ _id, bodyId }) => [
        ctx.db.delete("chapterBodies", bodyId),
        ctx.db.delete("chapterVersions", _id),
      ]),
    );
    recordDeletions("autosaves", deleted.length);
    const hasMoreHere = expired.length > DELETE_BATCH;
    if (hasMoreHere || !isDone) {
      await ctx.scheduler.runAfter(0, internal.cleanup.autosaves.run, {
        resume: { now, cursor: hasMoreHere ? cursor : continueCursor },
      });
    }
    return null;
  },
});

/** 현재 버전이거나, 챕터의 같은 구간에서 가장 먼저 밀려난 자동 저장인지. */
async function isKept(
  { db }: Pick<MutationCtx, "db">,
  { _id, chapterId, supersededAt }: Doc<"chapterVersions">,
  now: number,
): Promise<boolean> {
  if (supersededAt === undefined) {
    return true;
  }
  const tier = TIERS.find(({ maxAge }) => now - supersededAt <= maxAge);
  if (tier === undefined) {
    return false;
  }
  // 단계를 벗어난 버전은 이번에 지울 수도 있어 견주지 않는다. 견주면 지우는 순서에 따라 결과가 달라진다.
  const start = Math.max(supersededAt - (supersededAt % tier.bucket), now - tier.maxAge);
  const first = await db
    .query("chapterVersions")
    .withIndex("by_chapter_and_source_and_superseded_at", (q) =>
      q.eq("chapterId", chapterId).eq("source", "autosave").gte("supersededAt", start),
    )
    .first();
  return first?._id === _id;
}
