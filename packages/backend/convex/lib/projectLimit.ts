import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel.js";
import type { OwnerMutationCtx } from "../owner.js";

/** 작가 한 명의 활성 프로젝트 한도(docs/REQUIREMENTS.md §7.1). */
const PROJECT_LIMIT = 20;

type ImportStatus = Doc<"imports">["progress"]["status"];

const RUNNING_IMPORT_STATUSES = [
  "awaiting-upload",
  "pending",
  "parsing",
  "persisting",
] as const satisfies readonly ImportStatus[];

/**
 * 한도가 찼으면 예외를 던진다. 새로 만들기, 되살리기, 가져오기 시작이 행을 쓰기 전에 부른다.
 *
 * `importing` 프로젝트는 세지 않는다. 그 가져오기를 이미 셌다. 그래서 가져오기를 드러낼 때는 부르지 않는다.
 */
export async function assertBelowProjectLimit({
  db,
  owner,
}: Pick<OwnerMutationCtx, "db" | "owner">): Promise<void> {
  const rows = await Promise.all([
    db
      .query("projects")
      .withIndex("by_owner_and_state", (q) =>
        q.eq("ownerId", owner._id).eq("lifecycle.state", "active"),
      )
      .take(PROJECT_LIMIT),
    ...RUNNING_IMPORT_STATUSES.map((status) =>
      db
        .query("imports")
        .withIndex("by_owner_and_status", (q) =>
          q.eq("ownerId", owner._id).eq("progress.status", status),
        )
        .take(PROJECT_LIMIT),
    ),
  ]);
  if (rows.flat().length >= PROJECT_LIMIT) {
    throw new ConvexError({ code: "project-limit-reached" });
  }
}
