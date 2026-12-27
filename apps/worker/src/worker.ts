// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import { createHash, timingSafeEqual } from "node:crypto";
import process from "node:process";
import type { JobOutcome } from "./job.js";
import { record } from "./log.js";
import { type JobKind, type JobRequest, parseJobRequest, parseSvgUpload } from "./request.js";
import type { SvgUploadHandler, SvgUploadResult } from "./svgUpload.js";

/** 같은 요청이 두 번 올 수 있다. 작업을 잡은 쪽만 일해야 한다(ADR-0021). */
export type JobHandler = (job: JobRequest) => Promise<JobOutcome>;

export interface WorkerOptions {
  /** 이 배포가 섬기는 Convex 의 주소. 다른 곳을 가리키는 요청은 거절한다. */
  convexUrl: string;
  handlers: Record<JobKind, JobHandler>;
  sanitizeUpload: SvgUploadHandler;
  secret: string;
  /** 답한 뒤에도 이 일이 끝날 때까지 함수를 살려 둔다. */
  waitUntil: (work: Promise<void>) => void;
}

const KINDS = new Map<string, JobKind>([
  ["/jobs/import", "import"],
  ["/jobs/export", "export"],
]);

const SVG_PATH = "/svg/sanitize";
const SVG_STATUS: Record<SvgUploadResult, number> = {
  sanitized: 204,
  rejected: 422,
  failed: 502,
  busy: 503,
};

const sha256 = (text: string) => createHash("sha256").update(text).digest();

const reply = (status: number, headers?: Record<string, string>) =>
  new Response(null, { status, ...(headers && { headers }) });

/** `maxRSS` 는 어느 운영체제에서나 KiB 다. */
const peakRssMb = () => Math.round(process.resourceUsage().maxRSS / 1024);

async function run(kind: JobKind, handler: JobHandler, job: JobRequest): Promise<void> {
  const startedAt = performance.now();
  const peakRssMbAtStart = peakRssMb();
  const measured = () => ({
    ...{ kind, jobId: job.jobId, ms: Math.round(performance.now() - startedAt) },
    ...{ peakRssMb: peakRssMb(), peakRssMbAtStart },
  });
  try {
    const outcome = await handler(job);
    record({ event: `job.${outcome}`, ...measured() });
  } catch (error) {
    record({ event: "job.failed", ...measured(), error });
  }
}

export function createWorker({
  convexUrl,
  handlers,
  sanitizeUpload,
  secret,
  waitUntil,
}: WorkerOptions) {
  // 길이가 같아야 견줄 수 있다. 해시로 견주면 비밀의 길이도 드러나지 않는다.
  const expected = sha256(`Bearer ${secret}`);

  return async (request: Request): Promise<Response> => {
    if (!timingSafeEqual(sha256(request.headers.get("authorization") ?? ""), expected)) {
      return reply(401);
    }
    const { pathname } = new URL(request.url);
    const kind = KINDS.get(pathname);
    if (kind === undefined && pathname !== SVG_PATH) {
      return reply(404);
    }
    if (request.method !== "POST") {
      return reply(405, { allow: "POST" });
    }
    if (kind === undefined) {
      // 올린 쪽이 결과를 기다린다. 작업과 달리 끝난 뒤에 답한다.
      const upload = parseSvgUpload(await request.text());
      return reply(upload === null ? 400 : SVG_STATUS[await sanitizeUpload(upload)]);
    }
    const job = parseJobRequest(await request.text(), convexUrl);
    if (job === null) {
      return reply(400);
    }
    waitUntil(run(kind, handlers[kind], job));
    return reply(202);
  };
}
