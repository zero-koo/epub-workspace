import type { ChapterDoc } from "@epub/chapter";
import type { Comparison } from "./compare.js";

/** 워커에서 견준다. `signal` 이 그만두면 계산도 멈추고, 답은 오지 않는다. */
export const compareAside = (
  before: ChapterDoc,
  after: ChapterDoc,
  signal: AbortSignal,
): Promise<Comparison> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", ({ data }: MessageEvent<Comparison>) => {
      worker.terminate();
      resolve(data);
    });
    worker.addEventListener("error", () => {
      worker.terminate();
      reject(new Error("비교하지 못했다"));
    });
    signal.addEventListener("abort", () => worker.terminate());
    worker.postMessage([before, after]);
  });
