/** 진행 창의 줄(docs/SCREENS.md §7). 서버의 상태와 이 탭의 올리기와 이 기기의 기록을 한 줄로 합친다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ImportSummary } from "@epub/backend/convex/imports.js";
import { formatCount } from "../../lib/format.js";
import { type ImportFailure, importFailureMessage } from "../../lib/messages.js";
import type { Notes } from "./device.js";
import type { Problem, Upload, UploadsState } from "./uploads.js";

type ImportId = Id<"imports">;
type WorkingStatus = "pending" | "parsing" | "persisting";

const DAY = 24 * 60 * 60 * 1000;

const WORKING: Record<WorkingStatus, string> = {
  pending: "차례를 기다리는 중",
  parsing: "책을 읽는 중",
  persisting: "챕터를 저장하는 중",
};
const CUT = "다른 탭에서 올리는 중이거나 올리기가 끊겼습니다.";

/** 같은 파일을 다시 고르면 될 수 있는 이유(docs/SCREENS.md §16.2). */
const RETRYABLE: ReadonlySet<string> = new Set<ImportFailure>([
  "upload-not-finished",
  "source-changed",
  "source-unreadable",
  "deadline-exceeded",
  "worker-unreachable",
  "worker-never-claimed",
  "worker-failed",
  "internal-error",
]);

export type LineState =
  /** `ratio` 가 `null` 이면 얼마나 올랐는지 모른다. */
  | { kind: "sending"; ratio: number | null }
  | { kind: "cut"; problem?: string }
  | {
      kind: "working";
      status: WorkingStatus;
      /** 이 탭이 올렸다. 닫아도 된다고 알린다. */
      isOurs: boolean;
      /** 뒤에 고른 같은 파일이 이것을 따라왔다. */
      isRepeated: boolean;
    }
  | { kind: "done"; title: string; warningCount: number }
  | ({ kind: "failed" } & Problem);

export interface Line {
  /** 올리기가 끝나 서버의 줄이 되어도 같다. */
  key: string;
  /** 서버에 자리가 없으면 `null` 이다. */
  importId: ImportId | null;
  /** 이 기기에서 고른 파일이 아니면 `null` 이다. */
  fileName: string | null;
  state: LineState;
}

export interface LineSources extends UploadsState {
  /** 최근 것부터. */
  summaries: readonly ImportSummary[];
  /** 앞의 가져오기에 밀린 것과 그 앞의 것. */
  repeats: ReadonlyMap<ImportId, ImportId>;
  /** 이 화면이 서버의 상태를 본 적이 있는 가져오기. 목록에 없으면 보일 책이 없다. */
  seen: ReadonlySet<ImportId>;
  notes: Notes;
  now: number;
}

export function linesOf(sources: LineSources): Line[] {
  const { summaries, uploads, repeats, seen, notes, now } = sources;
  const listed = new Set(summaries.map(({ importId }) => importId));
  const loose = uploads.filter(
    ({ importId }) =>
      importId === null || !(listed.has(importId) || repeats.has(importId) || seen.has(importId)),
  );
  const isShown = (summary: ImportSummary): boolean =>
    !("finishedAt" in summary) ||
    (now - summary.finishedAt < DAY && notes.get(summary.importId)?.isClosed !== true);

  return [
    ...loose.toReversed().flatMap((upload) => {
      const state = uploadState(upload);
      return state === null ? [] : lineOfUpload(upload, state);
    }),
    ...summaries.filter(isShown).flatMap((summary) => {
      const { importId } = summary;
      const upload = uploads.find((candidate) => candidate.importId === importId);
      const state = stateOf(summary, sources);
      if (state === null) {
        return [];
      }
      const fileName = notes.get(importId)?.fileName ?? null;
      return upload === undefined
        ? { key: importId, importId, fileName, state }
        : lineOfUpload(upload, state);
    }),
  ];
}

/** 서버의 상태를 이 탭의 올리기와 합친다. 보일 때가 아니면 `null` 이다. */
export function stateOf(
  summary: ImportSummary,
  sources: Pick<LineSources, "uploads" | "leftovers" | "repeats">,
): LineState | null {
  const upload = sources.uploads.find(({ importId }) => importId === summary.importId);
  return upload === undefined || upload.step.kind === "begun"
    ? serverState(summary, upload !== undefined, sources)
    : uploadState(upload);
}

const lineOfUpload = ({ key, importId, file }: Upload, state: LineState): Line => ({
  key,
  importId,
  fileName: file.name,
  state,
});

/** 서버의 상태를 아직 모를 때. 그만두는 중이면 보이지 않는다. */
function uploadState({ step }: Upload): LineState | null {
  switch (step.kind) {
    case "stopping":
      return null;
    case "begun":
      return { kind: "working", status: "pending", isOurs: true, isRepeated: false };
    default:
      return step;
  }
}

function serverState(
  summary: ImportSummary,
  isOurs: boolean,
  { leftovers, repeats }: Pick<LineSources, "leftovers" | "repeats">,
): LineState | null {
  const isRepeated = [...repeats.values()].includes(summary.importId);
  switch (summary.status) {
    case "awaiting-upload": {
      const leftover = leftovers.get(summary.importId);
      if (isOurs || leftover?.kind === "begun") {
        // 구독이 곧 따라온다.
        return { kind: "working", status: "pending", isOurs, isRepeated };
      }
      // 서버에 물어보는 동안에는 보이지 않는다.
      return leftover?.kind === "cut" ? leftover : null;
    }
    case "done":
      return { kind: "done", title: summary.title, warningCount: summary.warningCount };
    case "failed":
      return {
        kind: "failed",
        message: importFailureMessage(summary.error),
        canRetry: RETRYABLE.has(summary.error),
      };
    default:
      return { kind: "working", status: summary.status, isOurs, isRepeated };
  }
}

/** 지금 하는 일을 한 줄로 적는다. */
export function stageOf(
  state: Extract<LineState, { kind: "sending" | "cut" | "working" }>,
): string {
  switch (state.kind) {
    case "sending":
      return "올리는 중";
    case "cut":
      return CUT;
    default:
      return WORKING[state.status];
  }
}

export const isRunning = ({ state }: Line): boolean =>
  state.kind === "sending" || state.kind === "cut" || state.kind === "working";

/** 접힌 창에 적는 한 줄. */
export function summaryOf(lines: readonly Line[]): string {
  const running = lines.filter(isRunning).length;
  if (running > 0) {
    return `${formatCount(running)}권 가져오는 중`;
  }
  const failed = lines.filter(({ state }) => state.kind === "failed").length;
  return failed > 0 ? `${formatCount(failed)}권 가져오지 못함` : "가져오기 끝남";
}
