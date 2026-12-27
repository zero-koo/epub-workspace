import { internal } from "../_generated/api.js";
import type { Doc } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";
import { internalMutation } from "../_generated/server.js";
import { isRunning, type RunningJob } from "../jobAccess.js";
import { failJob } from "../jobs.js";
import { recordDeletions } from "../log.js";

const FINISHED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * 행 하나가 1 MiB 까지 갈 수 있고, 실패로 끝낼 때 원본을 떼느라 네 번 읽는다(찾기, 고치기, 다시 찾기, 고치기). 한
 * 트랜잭션은 16 MiB 까지 읽는다. 넘기면 매시간 같은 행에서 멈춘다.
 */
const BATCH = 3;

/** 마감이 지난 작업을 실패로 끝내고 오래된 가져오기 행을 지운다(docs/ARCHITECTURE.md §5.7). */
export const run = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const overdue = await findOverdue(ctx);
    await Promise.all(overdue.map(async (job) => await failJob(ctx, job, "deadline-exceeded")));
    const deleted = overdue.length > 0 ? 0 : await deleteOldImports(ctx);
    recordDeletions("jobs", deleted);
    if (overdue.length > 0 || deleted > 0) {
      await ctx.scheduler.runAfter(0, internal.cleanup.jobs.run, {});
    }
    return null;
  },
});

const IMPORT_STATUSES = ["pending", "parsing", "persisting"] as const;
export const EXPORT_STATUSES = ["pending", "packaging", "validating"] as const;

/** 마감이 지난 작업 한 묶음. 상태 하나에 있는 것만 준다. */
async function findOverdue({ db }: MutationCtx): Promise<RunningJob[]> {
  const now = Date.now();
  for (const status of IMPORT_STATUSES) {
    // biome-ignore lint/performance/noAwaitInLoops: 찾으면 멈춘다. 모두 읽으면 읽기 한도를 넘을 수 있다
    const rows = await db
      .query("imports")
      .withIndex("by_status_and_deadline_at", (q) =>
        q.eq("progress.status", status).lte("progress.deadlineAt", now),
      )
      .take(BATCH);
    if (rows.length > 0) {
      return rows.filter(isRunning).map((row) => ({ kind: "import", row }));
    }
  }
  for (const status of EXPORT_STATUSES) {
    // biome-ignore lint/performance/noAwaitInLoops: 위와 같다
    const rows = await db
      .query("exports")
      .withIndex("by_status_and_deadline_at", (q) =>
        q.eq("progress.status", status).lte("progress.deadlineAt", now),
      )
      .take(BATCH);
    if (rows.length > 0) {
      return rows.filter(isRunning).map((row) => ({ kind: "export", row }));
    }
  }
  return [];
}

/** 프로젝트 없이 끝나는 상태. `done` 은 언제나 프로젝트가 있고 영구 삭제가 함께 지운다. */
const WITHOUT_PROJECT = [
  "failed",
  "duplicate",
] as const satisfies readonly Doc<"imports">["progress"]["status"][];

/** 30일 전에 프로젝트 없이 끝난 가져오기를 한 묶음 지우고 지운 수를 돌려준다. */
async function deleteOldImports({ db }: MutationCtx): Promise<number> {
  const cutoff = Date.now() - FINISHED_RETENTION_MS;
  for (const status of WITHOUT_PROJECT) {
    // biome-ignore lint/performance/noAwaitInLoops: 찾으면 멈춘다. 모두 읽으면 읽기 한도를 넘을 수 있다
    const rows = await db
      .query("imports")
      .withIndex("by_status_and_finished_at", (q) =>
        q.eq("progress.status", status).lte("progress.finishedAt", cutoff),
      )
      .take(BATCH);
    if (rows.length > 0) {
      await Promise.all(rows.map(({ _id }) => db.delete("imports", _id)));
      return rows.length;
    }
  }
  return 0;
}
