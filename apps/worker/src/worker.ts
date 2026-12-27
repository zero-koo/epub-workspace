// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import { createHash, timingSafeEqual } from "node:crypto";
import { record } from "./log.js";
import { type JobRequest, parseJobRequest } from "./request.js";

export type JobKind = "export" | "import";

/** 같은 요청이 두 번 올 수 있다. 작업을 잡은 쪽만 일해야 한다(ADR-0021). */
export type JobHandler = (job: JobRequest) => Promise<void>;

export interface WorkerOptions {
  /** 이 배포가 섬기는 Convex 의 주소. 다른 곳을 가리키는 요청은 거절한다. */
  convexUrl: string;
  handlers: Record<JobKind, JobHandler>;
  secret: string;
  /** 답한 뒤에도 이 일이 끝날 때까지 함수를 살려 둔다. */
  waitUntil: (work: Promise<void>) => void;
}

const KINDS = new Map<string, JobKind>([
  ["/jobs/import", "import"],
  ["/jobs/export", "export"],
]);

const sha256 = (text: string) => createHash("sha256").update(text).digest();

const reply = (status: number, headers?: Record<string, string>) =>
  new Response(null, { status, ...(headers && { headers }) });

async function run(kind: JobKind, handler: JobHandler, job: JobRequest): Promise<void> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  try {
    await handler(job);
    record({ event: "job.finished", kind, jobId: job.jobId, ms: elapsed() });
  } catch (error) {
    record({ event: "job.failed", kind, jobId: job.jobId, ms: elapsed(), error });
  }
}

export function createWorker({ convexUrl, handlers, secret, waitUntil }: WorkerOptions) {
  // 길이가 같아야 견줄 수 있다. 해시로 견주면 비밀의 길이도 드러나지 않는다.
  const expected = sha256(`Bearer ${secret}`);

  return async (request: Request): Promise<Response> => {
    if (!timingSafeEqual(sha256(request.headers.get("authorization") ?? ""), expected)) {
      return reply(401);
    }
    const kind = KINDS.get(new URL(request.url).pathname);
    if (kind === undefined) {
      return reply(404);
    }
    if (request.method !== "POST") {
      return reply(405, { allow: "POST" });
    }
    const job = parseJobRequest(await request.text(), convexUrl);
    if (job === null) {
      return reply(400);
    }
    waitUntil(run(kind, handlers[kind], job));
    return reply(202);
  };
}
