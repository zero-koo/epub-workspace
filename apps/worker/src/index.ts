// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import process from "node:process";
import { validateInSandbox } from "@epub/epub-validate/sandbox";
import { waitUntil } from "@vercel/functions";
import { createExporter } from "./export.js";
import { createSvgSanitizer } from "./svgSanitizer.js";
import { createSvgUploadHandler } from "./svgUpload.js";
import { createWorker } from "./worker.js";

/** 없으면 함수가 뜨지 않는다. 비밀 없이 모두 받는 것보다 낫다. */
function required(name: "CONVEX_URL" | "EPUBCHECK_SNAPSHOT_ID" | "WORKER_SECRET"): string {
  // biome-ignore lint/style/noProcessEnv: Vercel 은 설정을 환경 변수로만 준다. 읽는 곳은 여기 하나다
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} 환경 변수가 없습니다.`);
  }
  return value;
}

const snapshotId = required("EPUBCHECK_SNAPSHOT_ID");
/** 인스턴스에 하나다. 가져오기도 이것으로 정화한다. */
const sanitizeSvg = createSvgSanitizer({ threadUrl: new URL("./svgThread.mjs", import.meta.url) });

const fetch = createWorker({
  convexUrl: required("CONVEX_URL"),
  secret: required("WORKER_SECRET"),
  waitUntil,
  sanitizeUpload: createSvgUploadHandler(sanitizeSvg),
  handlers: {
    // 가져오기 티켓(epub-workspace#38)이 채운다.
    import: () => Promise.resolve(),
    export: createExporter({
      validate: (epub, signal) => validateInSandbox(epub, { snapshotId, waitUntil, signal }),
    }),
  },
});

// biome-ignore lint/style/noDefaultExport: Vercel 의 Node 런타임이 기본 내보내기의 fetch 를 부른다
export default { fetch };
