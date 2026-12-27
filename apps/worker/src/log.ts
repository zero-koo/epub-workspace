import type { JobKind } from "./request.js";

type LogEntry = { jobId: string; kind: JobKind; ms: number } & (
  | { event: "job.failed"; error: unknown }
  | { event: "job.finished" }
);

/**
 * 작업자가 로그를 남기는 유일한 곳(ADR-0024). 오류는 이름만 남긴다. 메시지에는 원고, 파일 이름, 서명 주소가 들어 있을 수 있다.
 */
export function record(entry: LogEntry): void {
  if (entry.event === "job.finished") {
    // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
    console.info(JSON.stringify(entry));
    return;
  }
  const error = entry.error instanceof Error ? entry.error.name : typeof entry.error;
  // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
  console.error(JSON.stringify({ ...entry, error }));
}
