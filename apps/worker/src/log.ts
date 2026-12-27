import { codeOf } from "./job.js";
import type { JobKind } from "./request.js";

/** `ENOSPC`, `missing-image`, `http-403` 같은 것. */
const CODE = /^[A-Za-z0-9_-]{1,40}$/u;

type LogEntry = { jobId: string; kind: JobKind } & (
  | { event: "job.failed"; ms: number; error: unknown }
  | { event: "job.finished"; ms: number }
  /** 단계마다 걸린 밀리초와 책의 크기. */
  | {
      event: "export.measured";
      steps: Record<string, number>;
      byteSize: number;
      chapters: number;
      assets: number;
    }
  /** epubcheck 가 답하지 않았거나 그 답을 적지 못했다(`not-saved`). */
  | {
      event: "validation.failed";
      attempt: number;
      status: string;
      reason?: string;
      httpStatus?: number;
    }
);

/**
 * 작업자가 로그를 남기는 유일한 곳(ADR-0024). 오류는 이름과 정해진 코드만 남긴다. 메시지에는 원고, 파일 이름, 서명 주소가 들어 있을 수 있다.
 */
export function record(entry: LogEntry): void {
  switch (entry.event) {
    case "job.failed": {
      const { error } = entry;
      const name = error instanceof Error ? error.name : typeof error;
      const code = codeOf(error) ?? (error as { code?: unknown } | null)?.code;
      const known = typeof code === "string" && CODE.test(code) ? { code } : {};
      // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
      console.error(JSON.stringify({ ...entry, error: name, ...known }));
      return;
    }
    case "validation.failed":
      // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
      console.error(JSON.stringify(entry));
      return;
    default:
      // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
      console.info(JSON.stringify(entry));
  }
}
