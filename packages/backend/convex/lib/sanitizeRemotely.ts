/** 작업자에게 SVG 정화를 맡긴다(docs/ARCHITECTURE.md §8.1). */

import { record } from "../log.js";
import { connectWorker, type PostToWorker } from "./workerCall.js";

/** 작업자에게만 주는 서명 주소. */
export interface SvgLinks {
  sourceUrl: string;
  uploadUrl: string;
}

/** `failed` 는 작업자가 30초 안에 답하지 않았거나 정화본을 만들지 못한 것, `busy` 는 차례가 오지 않은 것이다. */
export type SanitizeResult = "sanitized" | "rejected" | "failed" | "busy";

const RESULTS = new Map<number, SanitizeResult>([
  [204, "sanitized"],
  [422, "rejected"],
  [503, "busy"],
]);
const RETRY_MS = 1000;

/**
 * 하나씩 차례로 맡기고 결과를 받은 순서대로 준다. 함께 보내면 뒤의 것이 앞의 것을 기다리다 30초를 넘긴다. `until` 이
 * 지나면 남은 것은 맡기지 않고 `busy` 로 답한다.
 */
export async function sanitizeRemotely(
  files: readonly SvgLinks[],
  until: number,
): Promise<SanitizeResult[]> {
  const post = connectWorker();
  if (post === null) {
    record("error", "svg.worker_not_configured", { files: files.length });
    return files.map(() => "failed");
  }
  const results: SanitizeResult[] = [];
  for (const links of files) {
    // biome-ignore lint/performance/noAwaitInLoops: 작업자는 한 번에 하나만 정화한다
    results.push(await sanitizeOne(post, links, until));
  }
  return results;
}

async function sanitizeOne(
  post: PostToWorker,
  links: SvgLinks,
  until: number,
): Promise<SanitizeResult> {
  while (Date.now() < until) {
    // biome-ignore lint/performance/noAwaitInLoops: 작업자가 바쁠 때만 다시 부른다
    const status = await post("/svg/sanitize", links);
    const result = RESULTS.get(status) ?? "failed";
    if (result !== "busy") {
      if (result === "failed") {
        record("error", "svg.worker_call_failed", { status });
      }
      return result;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, RETRY_MS);
    });
  }
  return "busy";
}
