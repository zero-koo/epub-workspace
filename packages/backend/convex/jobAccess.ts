/**
 * 작업자가 부르는 함수의 확인(ADR-0021 결정 4). 작업 토큰을 확인하는 곳은 여기 하나다.
 *
 * 작업자에게 여는 함수는 `jobQuery`·`jobMutation`·`jobAction` 으로만 선언하고, 문서는 `getInJob` 으로만 가져온다.
 */

import type { RegisteredAction, RegisteredMutation, RegisteredQuery } from "convex/server";
import { ConvexError, type ObjectType, type PropertyValidators, v } from "convex/values";
import { validate } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { ActionCtx, DatabaseReader, MutationCtx, QueryCtx } from "./_generated/server.js";
import { action, internalMutation, mutation, query } from "./_generated/server.js";

export const jobIdValidator = v.union(v.id("imports"), v.id("exports"));
export type JobId = Id<"exports"> | Id<"imports">;

type Running<Row extends Doc<"exports"> | Doc<"imports">> = Row & {
  progress: Extract<Row["progress"], { deadlineAt: number }>;
};

/** 시작했고 아직 끝나지 않은 작업. */
export type RunningJob =
  | { kind: "export"; row: Running<Doc<"exports">> }
  | { kind: "import"; row: Running<Doc<"imports">> };

/** 가져오기의 `project` 는 작업자가 첫 내용을 쓰기 전까지 `null` 이다. */
export type Job =
  | (Extract<RunningJob, { kind: "export" }> & { project: Doc<"projects"> })
  | (Extract<RunningJob, { kind: "import" }> & { project: Doc<"projects"> | null });

export type JobQueryCtx = QueryCtx & { job: Job };
export type JobMutationCtx = MutationCtx & { job: Job };
/**
 * `db` 가 없다. `job` 은 시작할 때의 값이고 그 뒤에 밀려날 수 있다. 읽고 쓰는 일은 `internalJobMutation` 에
 * `credentials` 를 넘겨서 한다.
 */
export type JobActionCtx = ActionCtx & { job: Job; credentials: Credentials };

/** 끝났거나 밀려난 작업에 주는 답. handler 도 작업자를 멈추게 할 때 이것을 돌려준다. */
export const ENDED = { ended: true } as const;
type Ended = typeof ENDED;

/** 작업 함수의 답. `ended` 면 작업자는 멈춘다. handler 가 `ENDED` 를 돌려줘도 그 전에 쓴 것은 남는다. */
export type JobAnswer<Value> = Ended | { ended: false; value: Value };

const credentialFields = { jobId: jobIdValidator, token: v.string() };
type Credentials = ObjectType<typeof credentialFields>;

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const isRunning = <Row extends Doc<"exports"> | Doc<"imports">>(
  row: Row | null,
): row is Running<Row> => row !== null && "deadlineAt" in row.progress;

/** 없거나, 올리기를 기다리거나, 끝난 작업은 `null` 이다. */
export async function findRunningJob(
  { db }: Pick<QueryCtx, "db">,
  jobId: JobId,
): Promise<RunningJob | null> {
  const importId = db.normalizeId("imports", jobId);
  if (importId !== null) {
    const row = await db.get("imports", importId);
    return isRunning(row) ? { kind: "import", row } : null;
  }
  const exportId = db.normalizeId("exports", jobId);
  const row = exportId && (await db.get("exports", exportId));
  return isRunning(row) ? { kind: "export", row } : null;
}

/** 멈춰야 하는 작업이면 `null`, 토큰이 틀렸으면 예외다. 끝난 작업에는 해시가 없어 토큰을 보지 않는다. */
async function authorize(
  ctx: Pick<QueryCtx, "db">,
  { jobId, token }: Credentials,
): Promise<Job | null> {
  const job = await findRunningJob(ctx, jobId);
  if (job === null) {
    return null;
  }
  if (job.row.progress.tokenHash !== (await hashToken(token))) {
    throw new ConvexError({ code: "invalid-job-token" });
  }
  const { projectId } = job.row;
  const project = projectId === undefined ? null : await ctx.db.get("projects", projectId);
  if (project === null) {
    return job.kind === "import" && projectId === undefined ? { ...job, project } : null;
  }
  const { state } = project.lifecycle;
  return state === "active" || state === "importing" ? { ...job, project } : null;
}

async function authorizeBeforeDeadline(
  ctx: Pick<QueryCtx, "db">,
  credentials: Credentials,
): Promise<Job | null> {
  const job = await authorize(ctx, credentials);
  if (job !== null && job.row.progress.deadlineAt <= Date.now()) {
    throw new ConvexError({ code: "job-deadline-exceeded" });
  }
  return job;
}

async function answer<Value>(
  job: Job | null,
  handle: (job: Job) => Promise<Ended | Value> | Ended | Value,
): Promise<JobAnswer<Value>> {
  const value = job === null ? ENDED : await handle(job);
  return isEnded(value) ? ENDED : { ended: false, value };
}

/** `jobAction` 이 단계에서 받은 「끝남」은 같은 객체가 아니므로 모양으로 본다. */
const isEnded = (value: unknown): value is Ended =>
  typeof value === "object" && value !== null && "ended" in value && value.ended === true;

interface Definition<Ctx, Args extends PropertyValidators, Value> {
  args: Args;
  handler: (ctx: Ctx, args: ObjectType<Args>) => Promise<Ended | Value> | Ended | Value;
}

type JobArgs<Args extends PropertyValidators> = Credentials & ObjectType<Args>;

/**
 * 인자를 Convex 대신 검사한다. Convex 의 검사는 어긋난 인자를 통째로 로그에 적어 토큰 원문이 남는다. 작업자와 Convex 의
 * 배포가 잠시 어긋나면 실제로 일어난다.
 *
 * action 에는 `db` 가 없어 id 가 글자인지만 본다. 다른 테이블의 id 는 단계가 문서를 가져올 때 걸린다.
 */
function parseArgs<Args extends PropertyValidators>(
  args: Args,
  given: unknown,
  db?: DatabaseReader,
): JobArgs<Args> {
  const expected = v.object({ ...args, ...credentialFields });
  if (!validate(expected, given, db && { db })) {
    throw new ConvexError({ code: "invalid-job-arguments" });
  }
  return given as JobArgs<Args>;
}

/** 마감을 보지 않는다. query 가 시각을 읽으면 답을 다시 쓸 수 없다. */
export const jobQuery = <Args extends PropertyValidators, Value>({
  args,
  handler,
}: Definition<JobQueryCtx, Args, Value>): RegisteredQuery<
  "public",
  JobArgs<Args>,
  Promise<JobAnswer<Value>>
> =>
  query({
    args: v.any(),
    handler: async (ctx, given: unknown) => {
      const parsed = parseArgs(args, given, ctx.db);
      return await answer(await authorize(ctx, parsed), (job) => handler({ ...ctx, job }, parsed));
    },
  });

const mutationDefinition = <Args extends PropertyValidators, Value>({
  args,
  handler,
}: Definition<JobMutationCtx, Args, Value>) => ({
  args: v.any(),
  handler: async (ctx: MutationCtx, given: unknown): Promise<JobAnswer<Value>> => {
    const parsed = parseArgs(args, given, ctx.db);
    return await answer(await authorizeBeforeDeadline(ctx, parsed), (job) =>
      handler({ ...ctx, job }, parsed),
    );
  },
});

export const jobMutation = <Args extends PropertyValidators, Value>(
  definition: Definition<JobMutationCtx, Args, Value>,
): RegisteredMutation<"public", JobArgs<Args>, Promise<JobAnswer<Value>>> =>
  mutation(mutationDefinition(definition));

/** `jobAction` 이 부르는 단계. 부를 때마다 토큰과 상태를 다시 본다. */
export const internalJobMutation = <Args extends PropertyValidators, Value>(
  definition: Definition<JobMutationCtx, Args, Value>,
): RegisteredMutation<"internal", JobArgs<Args>, Promise<JobAnswer<Value>>> =>
  internalMutation(mutationDefinition(definition));

/** action 에는 `db` 가 없어 `jobAction` 이 이것을 불러 작업을 얻는다. */
export const resolve = internalJobMutation({ args: {}, handler: ({ job }): Job => job });

export const jobAction = <Args extends PropertyValidators, Value>({
  args,
  handler,
}: Definition<JobActionCtx, Args, Value>): RegisteredAction<
  "public",
  JobArgs<Args>,
  Promise<JobAnswer<Value>>
> =>
  action({
    args: v.any(),
    handler: async (ctx, given: unknown): Promise<JobAnswer<Value>> => {
      const parsed = parseArgs(args, given);
      const credentials = { jobId: parsed.jobId, token: parsed.token };
      const found: JobAnswer<Job> = await ctx.runMutation(internal.jobAccess.resolve, credentials);
      return await answer(found.ended ? null : found.value, (job) =>
        handler({ ...ctx, job, credentials }, parsed),
      );
    },
  });

type JobTable = "assets" | "chapterBodies" | "chapters" | "chapterVersions" | "files";

/** 이 작업의 프로젝트에 있는 문서만 준다. 작업자가 보낸 id 는 모두 이것으로 가져온다. */
export async function getInJob<Table extends JobTable>(
  { db, job }: Pick<JobQueryCtx, "db" | "job">,
  table: Table,
  id: Id<Table>,
): Promise<Doc<Table>> {
  const doc: Doc<Table> | null = await db.get(table, id);
  if (doc === null || !isInJob(job, doc)) {
    throw new ConvexError({ code: "not-found" });
  }
  return doc;
}

function isInJob(
  job: Job,
  { _id, projectId }: { _id: string; projectId?: Id<"projects"> },
): boolean {
  // 가져오기의 원본은 프로젝트가 생기기 전까지 `projectId` 가 없다.
  const isSource = job.kind === "import" && job.row.fileId === _id;
  return isSource || (job.project !== null && job.project._id === projectId);
}
