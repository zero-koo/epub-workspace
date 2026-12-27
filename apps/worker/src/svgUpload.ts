import { record } from "./log.js";
import type { SvgUpload } from "./request.js";
import type { SanitizeSvg } from "./svgSanitizer.js";

/** `failed` 는 Blob 과 주고받지 못했거나 정화하는 스레드가 뜨지 않은 것이다. SVG 의 잘못이 아니다. */
export type SvgUploadResult = "busy" | "failed" | "rejected" | "sanitized";
export type SvgUploadHandler = (upload: SvgUpload) => Promise<SvgUploadResult>;

/** Convex 는 30초까지 기다린다. 정화가 22초까지 걸릴 수 있어 앞의 SVG 는 조금만 기다리고 비켜난다. */
const MAX_WAIT_MS = 3000;
const TRANSFER_MS = 10_000;

/** 편집기에서 올린 SVG 를 읽어 정화본을 새 파일로 올린다(docs/ARCHITECTURE.md §8.1). */
export function createSvgUploadHandler(sanitize: SanitizeSvg): SvgUploadHandler {
  return async ({ sourceUrl, uploadUrl }) => {
    const source = await transfer(sourceUrl);
    if (source === null) {
      return "failed";
    }
    const outcome = await sanitize(source, { maxWaitMs: MAX_WAIT_MS }).catch((error: unknown) => {
      record({ event: "svg.sanitizer_down", error });
      return null;
    });
    if (outcome === null) {
      return "failed";
    }
    if (outcome.status === "rejected") {
      record({ event: "svg.rejected", code: outcome.code });
    }
    if (outcome.status !== "sanitized") {
      return outcome.status;
    }
    const uploaded = await transfer(uploadUrl, {
      method: "PUT",
      headers: { "content-type": "image/svg+xml" },
      body: outcome.bytes as Uint8Array<ArrayBuffer>,
    });
    return uploaded === null ? "failed" : "sanitized";
  };
}

/** 서명 주소와 주고받는다. 실패하면 `null` 이다. 오류의 글에는 주소가 있을 수 있어 종류만 적는다. */
async function transfer(
  url: string,
  init: RequestInit & { method: "GET" | "PUT" } = { method: "GET" },
): Promise<Uint8Array | null> {
  const { method } = init;
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(TRANSFER_MS),
    });
    const body = new Uint8Array(await response.arrayBuffer());
    if (response.ok) {
      return body;
    }
    record({ event: "svg.transfer_failed", method, status: response.status });
  } catch {
    record({ event: "svg.transfer_failed", method, status: 0 });
  }
  return null;
}
