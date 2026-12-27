// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import { setTimeout as sleep } from "node:timers/promises";
import { ConvexError } from "convex/values";
import { hasEnded, type JobCalls } from "./job.js";

const ATTEMPTS = 8;
const PAUSE_MS = 500;

/**
 * 답을 잃었거나 배포의 쓰기 속도 한도(1초에 4 MiB, `TooManyWrites`)에 걸린 호출을 같은 인자로 다시 부른다. action 안에서 걸린
 * 한도는 이름 없는 서버 오류로 오므로, 백엔드가 이유를 말하지 않은 오류를 모두 다시 부른다.
 *
 * 다시 불러도 같은 결과인 함수에만 쓴다. `jobs.claim` 은 아니다(docs/ARCHITECTURE.md §7.2).
 */
export function retrying<Calls extends JobCalls>(calls: Calls, pauseMs = PAUSE_MS): Calls {
  const again = async <Value>(call: () => Promise<Value>): Promise<Value> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: 앞의 호출이 실패했을 때만 다시 부른다
        return await call();
      } catch (error) {
        if (attempt === ATTEMPTS || !isPassing(error)) {
          throw error;
        }
      }
      await sleep(attempt * pauseMs);
    }
  };
  return {
    ...calls,
    query: async (ref, args) => await again(async () => await calls.query(ref, args)),
    mutation: async (ref, args) => await again(async () => await calls.mutation(ref, args)),
    action: async (ref, args) => await again(async () => await calls.action(ref, args)),
  };
}

/** 백엔드가 거절했거나 작업이 끝났으면 다시 불러도 같다. 제한 시간을 넘긴 호출을 또 기다리면 작업의 시간이 다 된다. */
const isPassing = (error: unknown) =>
  !(
    error instanceof ConvexError ||
    hasEnded(error) ||
    (error instanceof DOMException && error.name === "TimeoutError")
  );
