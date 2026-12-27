// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/** `svgSanitizer.ts` 가 띄우는 스레드. SVG 바이트를 받아 정화한 바이트나 거절한 이유로 답한다. */

import { parentPort } from "node:worker_threads";
import { SvgError, sanitizeSvg } from "@epub/svg-sanitize";
import type { SvgAnswer } from "./svgSanitizer.js";

async function answer(bytes: Uint8Array): Promise<SvgAnswer> {
  try {
    return { status: "sanitized", bytes: await sanitizeSvg(bytes) };
  } catch (error) {
    return { status: "rejected", code: error instanceof SvgError ? error.code : "failed" };
  }
}

parentPort?.on("message", async (bytes: Uint8Array) => {
  parentPort?.postMessage(await answer(bytes));
});
