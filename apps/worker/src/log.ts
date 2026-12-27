// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import { constants } from "node:os";
import type { JobId } from "@epub/backend/convex/jobAccess.js";
import { ChapterError } from "@epub/chapter";
import { BuildError, EpubError, OpfError, ZipError } from "@epub/epub";
import type { SandboxOutcome } from "@epub/epub-validate/sandbox";
import { XmlError } from "@epub/xml";
import { ConvexError } from "convex/values";
import type { ExportStep } from "./export.js";
import type { ImportStep } from "./import.js";
import { codeOf } from "./job.js";
import type { JobKind } from "./request.js";
import type { SvgRejection } from "./svgSanitizer.js";
import { WorkerError } from "./workerError.js";

/** 작업자가 한 번 돈 것. 작업이 어떻게 끝났는지는 Convex 의 `job.ended` 가 적는다. */
interface JobRun {
  kind: JobKind;
  jobId: JobId;
  ms: number;
  /** 이 인스턴스가 뜬 뒤 가장 많이 쓴 메모리(RSS). 작업을 시작할 때의 값보다 크면 이 작업이 도는 동안 늘어난 것이다. */
  peakRssMb: number;
  peakRssMbAtStart: number;
}

/** 단계마다 걸린 밀리초와 책의 크기. */
interface Measured<Step extends string> {
  jobId: JobId;
  steps: ReadonlyMap<Step, number>;
  byteSize: number;
  chapters: number;
  assets: number;
}

type FailedValidation = Exclude<SandboxOutcome, { status: "checked" }>;
type FailureDetails = Omit<Extract<FailedValidation, { status: "failed-to-run" }>, "status">;

export type LogEntry =
  /** `job.stopped` 는 이미 끝났거나 밀려난 작업이라는 답을 듣고 멈춘 것이다. */
  | ({ event: "job.finished" | "job.stopped" } & JobRun)
  | ({ event: "job.failed"; error: unknown } & JobRun)
  | ({ event: "export.measured"; kind: "export" } & Measured<ExportStep>)
  | ({ event: "import.measured"; kind: "import" } & Measured<ImportStep>)
  /** epubcheck 가 답하지 않았거나 그 답을 적지 못했다(`not-saved`). */
  | ({
      event: "validation.failed";
      kind: "export";
      jobId: JobId;
      attempt: number;
      status: FailedValidation["status"] | "not-saved";
    } & Partial<FailureDetails>)
  | { event: "svg.rejected"; code: SvgRejection }
  | { event: "svg.sanitizer_down"; error: unknown }
  /** Blob 과 주고받지 못했다. 답이 없으면 상태가 0 이다. */
  | { event: "svg.transfer_failed"; method: "GET" | "PUT"; status: number };

const INFO: ReadonlySet<LogEntry["event"]> = new Set([
  "export.measured",
  "import.measured",
  "job.finished",
  "job.stopped",
]);

/**
 * 작업자가 로그를 남기는 유일한 곳(ADR-0024). 오류는 정해진 이름과 코드만 남긴다. 메시지에는 원고, 파일 이름, 서명 주소가 들어
 * 있을 수 있다.
 */
export function record(entry: LogEntry): void {
  const line = JSON.stringify({
    ...entry,
    ...("steps" in entry && { steps: Object.fromEntries(entry.steps) }),
    ...("error" in entry && describe(entry.error)),
  });
  // biome-ignore lint/suspicious/noConsole: Vercel 의 로그는 console 로만 쓴다
  console[INFO.has(entry.event) ? "info" : "error"](line);
}

/** 코드의 타입이 정해진 우리 오류. */
const OURS = [BuildError, ChapterError, EpubError, OpfError, WorkerError, XmlError, ZipError];
const PLATFORM_NAMES: ReadonlySet<string> = new Set([
  "AbortError",
  "ConvexError",
  "Error",
  "RangeError",
  "SyntaxError",
  "TimeoutError",
  "TypeError",
]);
/** 백엔드가 `ConvexError` 에 담는 코드의 모양. */
const BACKEND_CODE = /^[a-z][a-z-]{0,39}$/u;

/** 남이 만든 오류의 `name` 과 `code` 에는 아무 글이나 올 수 있다. 아는 값이 아니면 `other` 로 적는다. */
function describe(error: unknown): { error: string; code?: string } {
  if (!(error instanceof Error)) {
    return { error: "other" };
  }
  const { name } = error;
  const ours = OURS.find((type) => error instanceof type);
  if (ours !== undefined) {
    return { error: name, code: (error as InstanceType<typeof ours>).code };
  }
  const code = error instanceof ConvexError ? codeOf(error) : (error as { code?: unknown }).code;
  return {
    error: PLATFORM_NAMES.has(name) ? name : "other",
    ...(typeof code === "string" && { code: isKnown(error, code) ? code : "other" }),
  };
}

const isKnown = (error: Error, code: string): boolean =>
  error instanceof ConvexError ? BACKEND_CODE.test(code) : Object.hasOwn(constants.errno, code);
