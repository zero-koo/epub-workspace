import type { Doc, Id } from "../_generated/dataModel.js";
import type { JobError } from "../jobs.js";
import { type JobEnded, record } from "../log.js";

/**
 * 작업자가 쓸 수 있는 가장 긴 시간(Vercel Pro 의 800초)에 호출 두 번을 더한 860초보다 길다. 사라져서 다시 부른 작업은
 * 그만큼 짧게 쓴다. 진행 중인 내보내기가 읽는 버전을 지우지 않으려면 1시간보다 짧아야 한다(ADR-0023 결정 7).
 */
export const JOB_TIME_LIMIT_MS = 15 * 60 * 1000;

type Ending = { userId: Id<"users"> | undefined } & (
  | {
      kind: "import";
      row: Doc<"imports">;
      end: { result: "done" | "duplicate" } | { result: "failed"; error: JobError };
    }
  | {
      kind: "export";
      row: Doc<"exports">;
      end:
        | { result: "superseded" }
        | { result: "done"; validation: Extract<JobEnded, { validation: unknown }>["validation"] }
        | { result: "failed"; error: JobError };
    }
);

/**
 * 작업이 끝날 때마다 한 줄을 남긴다. 행을 끝난 상태로 바꾸는 mutation 이 마지막에 부른다. `row` 는 바꾸기 전의 행이다.
 *
 * `ms` 는 작업을 시작한 때부터다. 시작하지 못한 가져오기는 올리기를 요청한 때부터다.
 */
export function recordJobEnd(ending: Ending): void {
  const { row, userId } = ending;
  const { progress, projectId } = row;
  const startedAt =
    "deadlineAt" in progress ? progress.deadlineAt - JOB_TIME_LIMIT_MS : row._creationTime;
  const common = {
    event: "job.ended",
    ...(projectId !== undefined && { projectId }),
    ...(userId !== undefined && { userId }),
    ms: Math.round(Date.now() - startedAt),
  } as const;
  record(
    ending.kind === "import"
      ? { ...common, kind: ending.kind, jobId: ending.row._id, ...ending.end }
      : { ...common, kind: ending.kind, jobId: ending.row._id, ...ending.end },
  );
}
