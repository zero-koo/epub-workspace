// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/**
 * SVG 정화를 스레드 하나에서 차례로 돌린다(docs/ARCHITECTURE.md §11.1).
 *
 * 정화는 길면 십몇 초 동안 이벤트 루프를 멈추고 1 GB 가까이 쓴다. 같은 인스턴스가 다른 작업의 요청도 받으므로 스레드로
 * 떼어 내고, 한 번에 하나만 돌려 메모리를 지킨다.
 */

import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import type { SvgErrorCode } from "@epub/svg-sanitize";

/** 스레드가 뜨면 한 번 `ready` 를, SVG 를 받을 때마다 나머지 가운데 하나를 보낸다. */
export type SvgThreadMessage = { status: "ready" } | SvgAnswer;
export type SvgAnswer =
  { status: "sanitized"; bytes: Uint8Array } | { status: "rejected"; code: SvgErrorCode };

/** `timed-out` 은 제한 시간을 넘긴 것, `crashed` 는 메모리가 모자라거나 해서 스레드가 죽은 것이다. */
export type SvgRejection = SvgErrorCode | "timed-out" | "crashed";

export type SvgOutcome =
  | { status: "sanitized"; bytes: Uint8Array }
  | { status: "rejected"; code: SvgRejection }
  /** 기다리는 동안 차례가 오지 않았다. 이 SVG 의 잘못이 아니므로 다시 부르면 된다. */
  | { status: "busy" };

export interface SvgSanitizerOptions {
  /** `svgThread.ts` 를 묶은 파일. */
  threadUrl: URL;
  /** 차례가 온 뒤 하나를 정화하는 제한 시간. */
  timeoutMs?: number;
}

/**
 * `maxWaitMs` 안에 차례가 오지 않으면 `busy` 다. 적지 않으면 차례가 올 때까지 기다린다. 스레드가 뜨지 않으면 예외다. SVG 의
 * 잘못이 아니라 배포가 잘못된 것이다.
 */
export type SanitizeSvg = (
  bytes: Uint8Array,
  options?: { maxWaitMs?: number },
) => Promise<SvgOutcome>;

/** 상한까지 채운 입력이 Vercel 에서 17초 걸렸다. */
const TIMEOUT_MS = 22_000;
/** 상한까지 채운 입력이 쓰는 것보다 많고, 2 GB 인스턴스에서 다른 작업이 쓸 것을 남긴다. */
const HEAP_MB = 1000;

/** 함수 인스턴스마다 하나만 만든다. 여럿이면 저마다 스레드를 띄운다. */
export function createSvgSanitizer({
  threadUrl,
  timeoutMs = TIMEOUT_MS,
}: SvgSanitizerOptions): SanitizeSvg {
  let thread: Worker | undefined;
  let lastTurn: Promise<void> = Promise.resolve();

  const startThread = async (signal: AbortSignal): Promise<Worker> => {
    const started = new Worker(threadUrl, {
      // 환경 변수에는 Convex 와 나눈 비밀이 있다.
      env: {},
      // Vercel 은 `require()` 로 ES 모듈을 읽지 못하게 하는 옵션으로 Node 를 띄운다. 물려받으면 jsdom 이 뜨지 않는다.
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
    });
    // 듣는 곳이 없는 `error` 는 프로세스를 끝낸다.
    started.on("error", () => undefined);
    started.once("exit", () => {
      if (thread === started) {
        thread = undefined;
      }
    });
    started.unref();
    try {
      await once(started, "message", { signal });
      return started;
    } catch (error) {
      await started.terminate();
      throw new Error("SVG 를 정화하는 스레드가 뜨지 않았다", { cause: error });
    }
  };

  const run = async (bytes: Uint8Array): Promise<SvgOutcome> => {
    const signal = AbortSignal.timeout(timeoutMs);
    thread ??= await startThread(signal);
    const current = thread;
    // 큰 버퍼의 한 조각을 그대로 보내면 버퍼가 통째로 복사된다.
    const copy = new Uint8Array(bytes);
    current.postMessage(copy, [copy.buffer]);
    try {
      const [answer] = (await once(current, "message", { signal })) as [SvgAnswer];
      return answer;
    } catch {
      thread = undefined;
      await current.terminate();
      return { status: "rejected", code: signal.aborted ? "timed-out" : "crashed" };
    }
  };

  return async (bytes, { maxWaitMs } = {}) => {
    const previous = lastTurn;
    const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
    lastTurn = previous.then(async () => await finished);
    try {
      const isMyTurn = await comesWithin(previous, maxWaitMs);
      return isMyTurn ? await run(bytes) : { status: "busy" };
    } finally {
      finish();
    }
  };
}

async function comesWithin(turn: Promise<void>, ms: number | undefined): Promise<boolean> {
  if (ms === undefined) {
    await turn;
    return true;
  }
  const timer = new AbortController();
  try {
    return await Promise.race([
      turn.then(() => true),
      sleep(ms, false, { signal: timer.signal }).catch(() => false),
    ]);
  } finally {
    timer.abort();
  }
}
