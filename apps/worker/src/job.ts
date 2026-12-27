/**
 * 작업 하나를 잡고, 끝났다는 답을 들으면 멈추고, 시간 안에 끝낸다. 가져오기와 내보내기가 함께 쓴다
 * (docs/ARCHITECTURE.md §7.1).
 */

import type { api as backendApi } from "@epub/backend/convex/_generated/api.js";
import type { JobAnswer, JobId } from "@epub/backend/convex/jobAccess.js";
import { ConvexHttpClient } from "convex/browser";
import {
  anyApi,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  type FunctionType,
} from "convex/server";
import { ConvexError } from "convex/values";
import type { JobRequest } from "./request.js";

/** 백엔드에서는 타입만 가져온다. 실행할 때는 부른 이름이 그대로 함수의 이름이 된다. */
export const api = anyApi as unknown as typeof backendApi;

const SECOND = 1000;
/** 함수는 300초에 죽는다(`scripts/lib/bundle.ts`). 그 전에 멈춰야 실패를 적을 수 있다. */
const TIME_LIMIT_MS = 280 * SECOND;
const CALL_MS = 60 * SECOND;
const FAIL_MS = 10 * SECOND;

interface Credentials {
  jobId: JobId;
  token: string;
}

type JobFunction<Kind extends FunctionType> = FunctionReference<
  Kind,
  "public",
  Credentials & Record<string, unknown>,
  JobAnswer<unknown>
>;
type ArgsOf<Ref extends JobFunction<FunctionType>> = Omit<FunctionArgs<Ref>, keyof Credentials>;
type ValueOf<Ref extends JobFunction<FunctionType>> = Extract<
  FunctionReturnType<Ref>,
  { ended: false }
>["value"];

/** 이 작업의 토큰으로 백엔드를 부른다. 끝났거나 밀려난 작업이면 던지고, `runJob` 이 조용히 멈춘다. */
export interface JobCalls {
  query: <Ref extends JobFunction<"query">>(ref: Ref, args: ArgsOf<Ref>) => Promise<ValueOf<Ref>>;
  mutation: <Ref extends JobFunction<"mutation">>(
    ref: Ref,
    args: ArgsOf<Ref>,
  ) => Promise<ValueOf<Ref>>;
  action: <Ref extends JobFunction<"action">>(ref: Ref, args: ArgsOf<Ref>) => Promise<ValueOf<Ref>>;
}

export interface Job extends JobCalls {
  jobId: JobId;
  /** 시간이 다 되면 중단된다. 오래 걸리는 일에 모두 건다. */
  signal: AbortSignal;
  /** 남은 밀리초. */
  timeLeft: () => number;
}

class JobEnded extends Error {
  override readonly name = "JobEnded";
}

/** 백엔드가 예외에 담은 코드. */
export function codeOf(error: unknown): unknown {
  return error instanceof ConvexError ? (error.data as { code?: unknown } | null)?.code : undefined;
}

/** 끝났거나, 밀려났거나, 마감이 지난 작업이다. 아무것도 더 적지 않고 멈춘다. */
export const hasEnded = (error: unknown) =>
  error instanceof JobEnded || codeOf(error) === "job-deadline-exceeded";

/** 인자와 답의 타입은 `JobCalls` 가 지킨다. 답의 값이 `never` 라 어떤 함수의 답으로도 돌려줄 수 있다. */
type UntypedClient = Record<
  FunctionType,
  (ref: JobFunction<FunctionType>, args: object) => Promise<JobAnswer<never>>
>;

function callsFor({ jobId, token, convexUrl }: JobRequest, signal: AbortSignal): JobCalls {
  const client = new ConvexHttpClient(convexUrl, {
    // 켜 두면 함수의 로그를 이 작업자의 로그에 옮겨 적는다.
    logger: false,
    fetch: (input, init) =>
      fetch(input, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)]) }),
  }) as unknown as UntypedClient;
  const call = (kind: FunctionType) => async (ref: JobFunction<FunctionType>, args: object) => {
    const answer = await client[kind](ref, { ...args, jobId, token });
    if (answer.ended) {
      throw new JobEnded();
    }
    return answer.value;
  };
  return { query: call("query"), mutation: call("mutation"), action: call("action") };
}

/** 함께 돌린다. 하나가 던지면 나머지를 신호로 멈추고, 모두 끝난 뒤에 처음의 오류를 던진다. */
export async function runTogether(
  signal: AbortSignal,
  tasks: ((signal: AbortSignal) => Promise<void>)[],
): Promise<void> {
  const failure = new AbortController();
  const either = AbortSignal.any([signal, failure.signal]);
  await Promise.all(
    tasks.map(async (task) => {
      try {
        await task(either);
      } catch (error) {
        failure.abort(error);
      }
    }),
  );
  failure.signal.throwIfAborted();
}

/** `stopped` 는 이미 끝났거나, 밀려났거나, 다른 쪽이 잡은 작업이라 도중에 멈춘 것이다. */
export type JobOutcome = "finished" | "stopped";

/**
 * 작업을 잡은 쪽만 `work` 를 돌린다. `work` 가 던지면 `fail` 로 이유를 적고 그대로 던진다.
 *
 * 잡지 못하고 난 오류에는 `fail` 을 부르지 않는다. 같은 요청을 받은 다른 쪽이 일하고 있을 수 있다. 끝난 작업이면 아무것도
 * 적지 않고 `stopped` 로 돌아온다.
 */
export async function runJob(
  request: JobRequest,
  {
    work,
    fail,
  }: {
    work: (job: Job) => Promise<void>;
    fail: (calls: JobCalls, error: unknown) => Promise<unknown>;
  },
): Promise<JobOutcome> {
  const stopAt = Math.min(Date.now() + TIME_LIMIT_MS, request.deadlineAt);
  const timeLeft = () => Math.max(0, stopAt - Date.now());
  const signal = AbortSignal.timeout(timeLeft());
  const job: Job = { ...callsFor(request, signal), jobId: request.jobId, signal, timeLeft };
  let isClaimed = false;
  try {
    await job.mutation(api.jobs.claim, {});
    isClaimed = true;
    await work(job);
    return "finished";
  } catch (error) {
    if (hasEnded(error)) {
      return "stopped";
    }
    if (isClaimed) {
      // 적지 못하면 Convex 가 마감에 끝낸다. 처음의 오류를 가리지 않는다.
      await fail(callsFor(request, AbortSignal.timeout(FAIL_MS)), error).catch(() => undefined);
    }
    throw error;
  }
}
