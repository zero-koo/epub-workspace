/** `writeAudit` 을 부르는 mutation. 테스트에서만 있고 배포에는 들어가지 않는다. */

import { v } from "convex/values";
import { writeAudit } from "../convex/audit.js";
import { getOwned, ownerMutation } from "../convex/owner.js";

export const moveToTrash = ownerMutation({
  args: { projectId: v.id("projects"), failAfterwards: v.boolean() },
  handler: async (ctx, { projectId, failAfterwards }) => {
    const project = await getOwned(ctx, "projects", projectId);
    await writeAudit(ctx, {
      actor: "user",
      action: "soft-delete",
      notes: "author-request",
      project,
    });
    if (failAfterwards) {
      throw new Error("기록한 뒤에 실패");
    }
  },
});
