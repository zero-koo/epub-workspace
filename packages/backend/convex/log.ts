import type { Infer } from "convex/values";
import type { Id } from "./_generated/dataModel.js";
import type { JobError } from "./jobs.js";
import type { ImportWarningCode } from "./lib/importWarnings.js";
import type { fileKindValidator } from "./schema.js";

type FileKind = Infer<typeof fileKindValidator>;

/** 가져오기나 내보내기 하나의 끝. 만드는 곳은 `lib/jobEnd.ts` 하나다. */
export type JobEnded = {
  event: "job.ended";
  projectId?: Id<"projects">;
  userId?: Id<"users">;
  ms: number;
} & (
  | { kind: "import"; jobId: Id<"imports">; result: "done" | "duplicate" }
  | { kind: "export"; jobId: Id<"exports">; result: "superseded" }
  | {
      kind: "export";
      jobId: Id<"exports">;
      result: "done";
      validation: "fail" | "failed-to-run" | "pass" | "skipped-by-user" | "skipped-rate-limited";
    }
  | { kind: "import"; jobId: Id<"imports">; result: "failed"; error: JobError }
  | { kind: "export"; jobId: Id<"exports">; result: "failed"; error: JobError }
);

export type LogEntry =
  | JobEnded
  /** 드러낸 책 하나의 경고. `count` 는 일어난 횟수, `omitted` 는 상한을 넘어 코드를 잃은 경고의 건수다. */
  | {
      event: "import.warnings_by_code";
      jobId: Id<"imports">;
      byCode: readonly { code: ImportWarningCode; count: number }[];
      omitted: number;
    }
  /** epubcheck 를 한 번 돌려 나온 오류. 경고는 세지 않는다. `omitted` 는 등급과 코드를 모르는 나머지다. */
  | {
      event: "epubcheck.errors_by_code";
      jobId: Id<"exports">;
      byCode: readonly { code: EpubcheckCode; count: number }[];
      omitted: number;
    }
  | {
      event: "epubcheck.requested";
      jobId: Id<"exports">;
      answer: "cached" | "run" | "skipped-by-user" | "skipped-rate-limited";
    }
  /** 다른 탭이나 기기가 먼저 저장해 받지 않은 저장. */
  | { event: "chapter.save_stale"; userId: Id<"users">; projectId: Id<"projects"> }
  /** 30초 넘게 밀렸다가 서버와 다시 이어진 저장. */
  | { event: "editor.saves_delayed"; userId: Id<"users">; chapters: number; oldestMs: number }
  /** 기기에 남은 글을 되살릴지 물었다. `serverAhead` 는 그 사이 서버에 다른 저장이 있었는지다. */
  | { event: "editor.restore_offered"; userId: Id<"users">; serverAhead: boolean }
  | { event: "cleanup.deletions"; task: CleanupTask; count: number }
  | { event: "files.delete_retries" | "files.delete_stuck"; files: number }
  | { event: "files.drift"; filesWithoutRow: number; rowsWithoutFile: number }
  | { event: "files.stored"; kind: FileKind; files: number; bytes: number }
  | { event: "files.largest_project"; projectId: Id<"projects">; bytes: number }
  | { event: "jobs.worker_call_failed"; attempt: number; status: number }
  | { event: "jobs.worker_call_lost"; round: number }
  | { event: "svg.worker_call_failed"; status: number }
  | { event: "svg.worker_not_configured"; files: number };

/** 정리 작업의 이름. `cleanup/` 의 파일 이름과 같다. */
type CleanupTask =
  | "abandoned"
  | "autosaves"
  | "chapters"
  | "clips"
  | "exportParts"
  | "files"
  | "jobs"
  | "orphans"
  | "purge"
  | "trash"
  | "validation";

const EPUBCHECK_CODE = /^[A-Z]{2,4}[-_]\d{3}[a-z]?$/u;
/** epubcheck 의 규칙 id. 작업자가 보낸 글자라 `epubcheckCode` 를 지나야 로그에 적을 수 있다. */
export type EpubcheckCode = string & { readonly __brand: "EpubcheckCode" };

/** 규칙 id 의 모양이 아니면 `other` 로 센다. */
export const epubcheckCode = (code: string): EpubcheckCode =>
  (EPUBCHECK_CODE.test(code) ? code : "other") as EpubcheckCode;

const ERRORS: ReadonlySet<LogEntry["event"]> = new Set([
  "files.delete_stuck",
  "jobs.worker_call_failed",
  "jobs.worker_call_lost",
  "svg.worker_call_failed",
  "svg.worker_not_configured",
]);

/**
 * 백엔드가 로그를 남기는 유일한 곳(ADR-0024). 숫자, id, 정해진 코드만 받으므로 원고, 책 제목, 서명 주소가 로그에 들어가지
 * 않는다.
 *
 * mutation 이 충돌해 다시 돌면 앞에서 적은 줄도 남는다(docs/ARCHITECTURE.md §13).
 */
export function record(entry: LogEntry): void {
  const isError =
    ERRORS.has(entry.event) || (entry.event === "job.ended" && entry.result === "failed");
  const line = "byCode" in entry ? { ...entry, byCode: histogram(entry.byCode) } : entry;
  // biome-ignore lint/suspicious/noConsole: Convex 의 로그 스트림은 console 로만 쓴다
  console[isError ? "error" : "info"](JSON.stringify(line));
}

/** 같은 코드가 여러 번 있으면 더한다. */
function histogram(byCode: readonly { code: string; count: number }[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const { code, count } of byCode) {
    counts.set(code, (counts.get(code) ?? 0) + count);
  }
  return Object.fromEntries(counts);
}

/** 지운 것이 없으면 적지 않는다. 정리 작업은 대부분 할 일이 없이 돈다. */
export function recordDeletions(task: CleanupTask, count: number): void {
  if (count > 0) {
    record({ event: "cleanup.deletions", task, count });
  }
}
