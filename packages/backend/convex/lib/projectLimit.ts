import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { QueryCtx } from "../_generated/server.js";
import type { OwnerMutationCtx } from "../owner.js";

/** 작가 한 명의 활성 프로젝트 한도(docs/REQUIREMENTS.md §7.1). */
const PROJECT_LIMIT = 20;
/** 작가 한 명이 동시에 할 수 있는 가져오기(docs/REQUIREMENTS.md §7.1). */
const IMPORT_LIMIT = 3;

type ImportStatus = Doc<"imports">["progress"]["status"];

const RUNNING_IMPORT_STATUSES = [
  "awaiting-upload",
  "pending",
  "parsing",
  "persisting",
] as const satisfies readonly ImportStatus[];

/** 올리기를 기다리는 것부터 드러내기 전까지의 가져오기. `IMPORT_LIMIT` 개까지만 있다. */
export async function runningImportsOf(
  { db }: Pick<QueryCtx, "db">,
  ownerId: Id<"users">,
): Promise<Doc<"imports">[]> {
  const rows = await Promise.all(
    RUNNING_IMPORT_STATUSES.map((status) =>
      db
        .query("imports")
        .withIndex("by_owner_and_status", (q) =>
          q.eq("ownerId", ownerId).eq("progress.status", status),
        )
        .take(PROJECT_LIMIT),
    ),
  );
  return rows.flat();
}

export async function assertBelowImportLimit(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
): Promise<void> {
  if ((await runningImportsOf(ctx, ctx.owner._id)).length >= IMPORT_LIMIT) {
    throw new ConvexError({ code: "import-limit-reached" });
  }
}

/**
 * 한도가 찼으면 예외를 던진다. 새로 만들기, 되살리기, 가져오기 시작이 행을 쓰기 전에 부른다.
 *
 * `importing` 프로젝트는 세지 않는다. 그 가져오기를 이미 셌다. 그래서 가져오기를 드러낼 때는 부르지 않는다.
 */
export async function assertBelowProjectLimit(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
): Promise<void> {
  const rows = await Promise.all([
    ctx.db
      .query("projects")
      .withIndex("by_owner_and_state", (q) =>
        q.eq("ownerId", ctx.owner._id).eq("lifecycle.state", "active"),
      )
      .take(PROJECT_LIMIT),
    runningImportsOf(ctx, ctx.owner._id),
  ]);
  if (rows.flat().length >= PROJECT_LIMIT) {
    throw new ConvexError({ code: "project-limit-reached" });
  }
}
