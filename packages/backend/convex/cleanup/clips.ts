import { v } from "convex/values";
import { internal } from "../_generated/api.js";
import { internalMutation } from "../_generated/server.js";
import { recordDeletions } from "../log.js";

/** 하나가 32 KiB 까지라 한 묶음이 640 KiB 를 넘지 않는다. 배포 전체의 쓰기 한도를 혼자 쓰지 않는다(부채 D25). */
const BATCH = 20;

/**
 * 작가 한 명의 상용구를 모두 지운다. 한 묶음을 지우고 남으면 스스로 다시 예약한다.
 *
 * 상용구는 프로젝트에 딸리지 않아 프로젝트의 영구 삭제가 지우지 않는다. 계정을 지우는 흐름이 부른다
 * (docs/ARCHITECTURE.md §5.7). 작가가 더 만들지 못하게 막은 뒤에 불러야 한다.
 */
export const purgeOwner = internalMutation({
  args: { ownerId: v.id("users") },
  handler: async (ctx, { ownerId }): Promise<null> => {
    const clips = await ctx.db
      .query("clips")
      .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
      .take(BATCH);
    await Promise.all(clips.map(({ _id }) => ctx.db.delete("clips", _id)));
    recordDeletions("clips", clips.length);
    if (clips.length === BATCH) {
      await ctx.scheduler.runAfter(0, internal.cleanup.clips.purgeOwner, { ownerId });
    }
    return null;
  },
});
