/** 감사 로그 module(docs/ARCHITECTURE.md §5.1). `auditLog` 는 추가만 하고, 다루는 곳은 여기 하나다. */

import { paginationOptsValidator } from "convex/server";
import type { Doc } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { ownerQuery } from "./owner.js";

/**
 * 누가 무엇을 왜 했는지. `notes` 가 `string` 이면 책 제목이나 본문이 들어올 수 있어 정해진 이유만 받는다.
 *
 * `hard-delete` 는 프로젝트를 `purging` 으로 바꾸는 mutation 이 적는다. 그 뒤로는 행에 이유가 남지 않는다.
 */
type AuditEvent =
  | { actor: "user"; action: "soft-delete" | "restore" | "hard-delete"; notes: "author-request" }
  | { actor: "system"; action: "hard-delete"; notes: "import-failed" | "retention-expired" };

export type AuditEntry = AuditEvent & {
  /** 대상 프로젝트. 이 프로젝트의 소유자가 `listMine` 으로 항목을 본다. */
  project: Pick<Doc<"projects">, "_id" | "ownerId">;
};

/** 기록하는 일과 같은 mutation 안에서 부른다. 그 mutation 이 실패하면 기록도 남지 않는다. */
export async function writeAudit(
  ctx: Pick<MutationCtx, "db">,
  { actor, action, notes, project }: AuditEntry,
): Promise<void> {
  await ctx.db.insert("auditLog", {
    actor,
    // 작가가 한 일은 언제나 소유자 자신이 한 일이다.
    ...(actor === "user" && { actorId: project.ownerId }),
    targetUserId: project.ownerId,
    targetResource: "projects",
    targetId: project._id,
    action,
    notes,
  });
}

/** 부른 작가의 항목을 최신순으로 한 쪽씩 준다. */
export const listMine = ownerQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) =>
    await ctx.db
      .query("auditLog")
      .withIndex("by_target_user", (q) => q.eq("targetUserId", ctx.owner._id))
      .order("desc")
      .paginate(paginationOpts),
});
