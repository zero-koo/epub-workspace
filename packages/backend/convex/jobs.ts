/** 작업의 시작, 잡기, 마감, 실패(docs/ARCHITECTURE.md §7.1, ADR-0021). 가져오기와 내보내기가 함께 쓴다. */

import { type Infer, type ObjectType, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { env, internalAction, internalMutation } from "./_generated/server.js";
import { writeAudit } from "./audit.js";
import { startPurge } from "./cleanup/purge.js";
import { deleteFiles } from "./files.js";
import {
  ENDED,
  findRunningJob,
  hashToken,
  type JobId,
  jobIdValidator,
  jobMutation,
  type RunningJob,
} from "./jobAccess.js";
import type { ReportedError } from "./lib/importErrors.js";
import { record } from "./log.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * 작업자가 쓸 수 있는 가장 긴 시간(Vercel Pro 의 800초)에 호출 두 번을 더한 860초보다 길다. 사라져서 다시 부른 작업은
 * 그만큼 짧게 쓴다. 진행 중인 내보내기가 읽는 버전을 지우지 않으려면 1시간보다 짧아야 한다(ADR-0023 결정 7).
 */
export const JOB_TIME_LIMIT_MS = 15 * MINUTE;

const CALL_TIMEOUT_MS = 30 * SECOND;
const CALL_ATTEMPTS = 2;
/** `callWorker` 가 해시를 적기까지 기다리는 시간. 지나면 작업자에게 닿지 않은 것으로 본다. */
const STORE_WAIT_MS = 20 * SECOND;
/** 해시를 적은 뒤 작업자가 잡기까지 기다리는 시간. 두 번 부르는 60초보다 길어야 도는 호출의 토큰을 바꾸지 않는다. */
const CLAIM_WAIT_MS = 75 * SECOND;
/** `callWorker` 를 예약하는 횟수. 처음 부른 것도 센다. */
const CALL_ROUNDS = 4;
const ACCEPTED = 202;
const TOKEN_BYTES = 32;
const TRAILING_SLASHES = /\/+$/u;

/** 작업 행에 남는 실패 이유. 오류의 글에는 원고나 주소가 섞일 수 있어 정해진 값만 적는다. */
export type JobError =
  | ReportedError
  | "deadline-exceeded"
  | "project-trashed"
  | "worker-never-claimed"
  | "worker-not-configured"
  | "worker-unreachable"
  | Infer<typeof exportErrorValidator>;

/** 작업자가 말하는 내보내기의 실패 이유. 앞의 여덟은 `packages/epub` 의 `BuildError` 와 `OpfError` 의 코드다. */
export const exportErrorValidator = literals(
  "missing-title",
  "missing-language",
  "invalid-language",
  "no-chapters",
  "missing-chapter",
  "missing-image",
  "missing-cover",
  "unsupported-asset",
  "asset-unavailable",
  "file-quota-exceeded",
  "worker-failed",
);
const callErrorValidator = v.union(
  v.literal("worker-not-configured"),
  v.literal("worker-unreachable"),
);

/**
 * `awaiting-upload` 인 가져오기나 방금 `pending` 으로 만든 내보내기를 시작한다. 작업자 호출과 마감을 예약한다.
 *
 * 이미 시작했거나 끝난 작업이면 예외다. 되살리면 일하던 작업자의 토큰이 바뀐다.
 */
export async function startJob(ctx: MutationCtx, jobId: JobId): Promise<void> {
  if (!(await isStartable(ctx, jobId))) {
    throw new Error("시작할 수 없는 작업이다");
  }
  const deadlineAt = Date.now() + JOB_TIME_LIMIT_MS;
  await setPending(ctx, jobId, { deadlineAt });
  await scheduleCall(ctx, { jobId, round: 1 });
  await ctx.scheduler.runAt(deadlineAt, internal.jobs.expire, { jobId });
}

async function isStartable({ db }: MutationCtx, jobId: JobId): Promise<boolean> {
  const importId = db.normalizeId("imports", jobId);
  if (importId !== null) {
    return (await db.get("imports", importId))?.progress.status === "awaiting-upload";
  }
  const progress = (await db.get("exports", jobId as Id<"exports">))?.progress;
  return progress?.status === "pending" && progress.tokenHash === undefined;
}

async function setPending(
  { db }: MutationCtx,
  jobId: JobId,
  fields: { deadlineAt: number; tokenHash?: string },
): Promise<void> {
  const progress = { ...fields, status: "pending" } as const;
  const importId = db.normalizeId("imports", jobId);
  await (importId === null
    ? db.patch("exports", jobId as Id<"exports">, { progress })
    : db.patch("imports", importId, { progress }));
}

/** 작업을 실패로 끝낸다. 가져오기가 만들던 프로젝트와 올린 원본도 지운다(docs/ARCHITECTURE.md §7.2). */
export async function failJob(
  ctx: MutationCtx,
  { kind, row }: RunningJob,
  error: JobError,
): Promise<void> {
  const progress = { status: "failed", finishedAt: Date.now(), error } as const;
  if (kind === "export") {
    await ctx.db.patch("exports", row._id, { progress });
    return;
  }
  await ctx.db.patch("imports", row._id, { progress, projectId: undefined });
  const project = row.projectId && (await ctx.db.get("projects", row.projectId));
  if (project?.lifecycle.state === "importing") {
    await startPurge(ctx, project._id);
    await writeAudit(ctx, {
      actor: "system",
      action: "hard-delete",
      notes: "import-failed",
      project,
    });
  }
  if (row.fileId !== undefined) {
    await deleteFiles(ctx, [row.fileId]);
  }
}

/** 작업자가 가장 먼저 부른다. `pending` 을 바꾼 쪽만 일하고 나머지는 「끝남」을 받는다. */
export const claim = jobMutation({
  args: {},
  handler: async ({ db, job: { kind, row } }) => {
    if (row.progress.status !== "pending") {
      return ENDED;
    }
    await (kind === "import"
      ? db.patch("imports", row._id, { progress: { ...row.progress, status: "parsing" } })
      : db.patch("exports", row._id, { progress: { ...row.progress, status: "packaging" } }));
    return null;
  },
});

/** `tokenHash` 는 예약할 때 행에 있던 값이다. 그 뒤에 바뀌었으면 다른 호출이 이어받은 것이라 아무것도 하지 않는다. */
const callFields = {
  jobId: jobIdValidator,
  round: v.number(),
  tokenHash: v.optional(v.string()),
};

async function scheduleCall(
  { scheduler }: MutationCtx,
  call: ObjectType<typeof callFields>,
): Promise<void> {
  await scheduler.runAfter(0, internal.jobs.callWorker, call);
  await scheduler.runAfter(STORE_WAIT_MS, internal.jobs.recallIfLost, call);
}

/**
 * action 은 도중에 죽어도 다시 돌지 않으므로 mutation 이 지켜본다. 해시가 그대로인 `pending` 이면 그 호출은 사라진
 * 것이다.
 */
export const recallIfLost = internalMutation({
  args: callFields,
  handler: async (ctx, call): Promise<null> => {
    const { jobId, round, tokenHash } = call;
    const job = await findRunningJob(ctx, jobId);
    if (job?.row.progress.status !== "pending" || job.row.progress.tokenHash !== tokenHash) {
      return null;
    }
    record("error", "jobs.worker_call_lost", { round });
    await (round < CALL_ROUNDS
      ? scheduleCall(ctx, { ...call, round: round + 1 })
      : failJob(ctx, job, "worker-never-claimed"));
    return null;
  },
});

/** 토큰을 만들어 해시만 행에 적고 원문은 작업자에게만 보낸다. 예약 인자는 Convex 가 보관하므로 토큰을 담지 않는다. */
export const callWorker = internalAction({
  args: callFields,
  handler: async (ctx, call): Promise<null> => {
    const { jobId } = call;
    const { WORKER_URL: url = "", WORKER_SECRET: secret = "" } = env;
    if (url === "" || secret === "") {
      record("error", "jobs.worker_not_configured", { jobs: 1 });
      await ctx.runMutation(internal.jobs.failUnclaimed, { jobId, error: "worker-not-configured" });
      return null;
    }
    const token = newToken();
    const tokenHash = await hashToken(token);
    const job = await ctx.runMutation(internal.jobs.storeTokenHash, {
      ...call,
      newHash: tokenHash,
    });
    if (job === null) {
      return null;
    }
    const isAccepted = await post(`${url.replace(TRAILING_SLASHES, "")}/jobs/${job.kind}`, secret, {
      jobId,
      token,
      deadlineAt: job.deadlineAt,
      convexUrl: env.CONVEX_CLOUD_URL,
    });
    if (!isAccepted) {
      await ctx.runMutation(internal.jobs.failUnclaimed, {
        jobId,
        tokenHash,
        error: "worker-unreachable",
      });
    }
    return null;
  },
});

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface JobRequest {
  jobId: JobId;
  token: string;
  deadlineAt: number;
  convexUrl: string;
}

/** 받아들여질 때까지 두 번 부른다. 같은 토큰을 보내므로 앞의 요청이 닿았어도 하나만 작업을 잡는다. */
async function post(url: string, secret: string, body: JobRequest): Promise<boolean> {
  for (let attempt = 1; attempt <= CALL_ATTEMPTS; attempt += 1) {
    let status = 0;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: 앞의 호출이 실패했을 때만 다시 부른다
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        // 따라가면 다른 곳에 토큰을 보낸다.
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      ({ status } = response);
    } catch {
      // 오류의 글에 주소나 헤더가 들어갈 수 있어 버린다. 상태 0 으로 남는다.
    }
    if (status === ACCEPTED) {
      return true;
    }
    record("error", "jobs.worker_call_failed", { attempt, status });
  }
  return false;
}

export const storeTokenHash = internalMutation({
  args: { ...callFields, newHash: v.string() },
  handler: async (ctx, { jobId, round, tokenHash, newHash }) => {
    const job = await findRunningJob(ctx, jobId);
    if (job?.row.progress.status !== "pending" || job.row.progress.tokenHash !== tokenHash) {
      return null;
    }
    const { deadlineAt } = job.row.progress;
    await setPending(ctx, jobId, { deadlineAt, tokenHash: newHash });
    await ctx.scheduler.runAfter(CLAIM_WAIT_MS, internal.jobs.recallIfLost, {
      jobId,
      round,
      tokenHash: newHash,
    });
    return { kind: job.kind, deadlineAt };
  },
});

/**
 * 답만 잃고 요청은 닿았을 수 있다. 작업자가 이미 잡은 작업은 그대로 둔다. `tokenHash` 를 주면 그 뒤에 새로 부른 작업도
 * 그대로 둔다.
 */
export const failUnclaimed = internalMutation({
  args: {
    jobId: jobIdValidator,
    tokenHash: v.optional(v.string()),
    error: callErrorValidator,
  },
  handler: async (ctx, { jobId, tokenHash, error }): Promise<null> => {
    const job = await findRunningJob(ctx, jobId);
    if (job?.row.progress.status !== "pending") {
      return null;
    }
    if (tokenHash === undefined || job.row.progress.tokenHash === tokenHash) {
      await failJob(ctx, job, error);
    }
    return null;
  },
});

/** 마감까지 끝나지 않은 작업을 실패로 끝낸다. 예약이 사라지면 `cleanup/jobs.ts` 가 같은 일을 한다. */
export const expire = internalMutation({
  args: { jobId: jobIdValidator },
  handler: async (ctx, { jobId }): Promise<null> => {
    const job = await findRunningJob(ctx, jobId);
    if (job !== null && job.row.progress.deadlineAt <= Date.now()) {
      await failOverdue(ctx, [job]);
    }
    return null;
  },
});

export async function failOverdue(ctx: MutationCtx, jobs: readonly RunningJob[]): Promise<void> {
  await Promise.all(jobs.map(async (job) => await failJob(ctx, job, "deadline-exceeded")));
  record("error", "jobs.deadline_exceeded", { jobs: jobs.length });
}
