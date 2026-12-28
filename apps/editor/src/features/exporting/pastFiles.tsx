import { useId } from "react";
import { formatMoment } from "../../lib/format.js";
import type { Live } from "../../lib/liveQuery.js";
import { exportFailureMessage } from "../../lib/messages.js";
import { Failure, Loading, Skeleton } from "../../ui/states.js";
import type { Download } from "./download.js";
import { DownloadButton, DownloadProblem } from "./downloadButton.js";
import type { ExportRow } from "./exportRow.js";
import { ValidationResult } from "./validation.js";

interface PastFilesProps {
  exports: Live<ExportRow[]>;
  /** 진행 자리에 이미 보이는 것. */
  shownAbove: ExportRow["exportId"] | undefined;
  download: Download;
}

/** 끝난 내보내기와 실패한 내보내기. 최근 것부터다. */
export function PastFiles({ exports, shownAbove, download }: PastFilesProps) {
  const { value: rows, error, retry } = exports;
  const past = rows?.filter(({ exportId }) => exportId !== shownAbove);
  if (past?.length === 0 && shownAbove !== undefined && error === null) {
    return null;
  }
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-semibold">지난 파일</h3>
      {error === null ? (
        <Rows download={download} rows={past} />
      ) : (
        <Failure
          message="지난 파일을 불러오지 못했습니다. 만든 파일은 그대로 있습니다."
          onRetry={retry}
        />
      )}
    </section>
  );
}

function Rows({ rows, download }: { rows: ExportRow[] | undefined; download: Download }) {
  if (rows === undefined) {
    return (
      <Loading label="지난 파일을 불러오는 중">
        <div className="flex flex-col gap-3 py-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      </Loading>
    );
  }
  return rows.length === 0 ? (
    <p className="text-muted">아직 내보낸 파일이 없습니다.</p>
  ) : (
    <ul className="flex flex-col divide-y divide-line">
      {rows.map((row) => (
        <PastFile download={download} key={row.exportId} row={row} />
      ))}
    </ul>
  );
}

function PastFile({
  row: { exportId, progress },
  download,
}: {
  row: ExportRow;
  download: Download;
}) {
  const timeId = useId();
  if (!("finishedAt" in progress)) {
    return null;
  }
  const isFailed = progress.status === "failed";
  return (
    <li className="flex flex-col gap-1 py-3 text-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium" id={timeId}>
          {formatMoment(progress.finishedAt, Date.now())}
        </p>
        {!isFailed && progress.hasFile ? (
          <DownloadButton describedBy={timeId} download={download} exportId={exportId} />
        ) : null}
        {isFailed || progress.hasFile ? null : (
          <p className="text-muted">파일은 최근 5개까지 남습니다</p>
        )}
      </div>
      {isFailed ? (
        <p className="text-danger">{exportFailureMessage(progress.error)}</p>
      ) : (
        <ValidationResult exportId={exportId} validation={progress.validation} />
      )}
      <DownloadProblem download={download} exportId={exportId} />
    </li>
  );
}
