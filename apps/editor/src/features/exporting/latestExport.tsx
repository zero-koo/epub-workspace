import { exportFailureMessage } from "../../lib/messages.js";
import { ProgressBar } from "../../ui/progressBar.js";
import type { Download } from "./download.js";
import { DownloadButton, DownloadProblem } from "./downloadButton.js";
import { type ExportRow, isRunning, runningText } from "./exportRow.js";
import { Refusal } from "./refusal.js";
import { ValidationResult } from "./validation.js";

interface LatestExportProps {
  /** 이 화면에서 지켜본 내보내기. 없으면 `undefined` 다. */
  row: ExportRow | undefined;
  /** 서버가 새 내보내기를 받기를 기다린다. */
  isStarting: boolean;
  download: Download;
  onOpenBookInfo: () => void;
}

/** 방금 누른 내보내기의 진행과 결과. */
export function LatestExport({ row, isStarting, download, onOpenBookInfo }: LatestExportProps) {
  const progress = row?.progress;
  const text = isStarting ? "내보내기를 시작하는 중" : progressText(row);
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="font-medium empty:hidden" role="status">
        {text}
      </p>
      {isStarting || (progress !== undefined && isRunning(progress)) ? (
        <div className="w-full">
          <ProgressBar label={text} ratio={null} />
        </div>
      ) : null}
      {!isStarting && progress?.status === "failed" ? (
        <Refusal code={progress.error} onOpenBookInfo={onOpenBookInfo}>
          {exportFailureMessage(progress.error)}
        </Refusal>
      ) : null}
      {!isStarting && row !== undefined && progress?.status === "done" ? (
        <>
          <ValidationResult
            exportId={row.exportId}
            key={row.exportId}
            validation={progress.validation}
          />
          {progress.hasFile ? (
            <DownloadButton download={download} exportId={row.exportId} isPrimary={true} />
          ) : null}
          <DownloadProblem download={download} exportId={row.exportId} />
        </>
      ) : null}
    </div>
  );
}

function progressText(row: ExportRow | undefined): string {
  if (row === undefined || row.progress.status === "failed") {
    return "";
  }
  return isRunning(row.progress) ? runningText(row.progress) : "다 만들었습니다.";
}
