import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useCallback, useEffect, useState } from "react";
import type { StartImport } from "../../contracts.js";
import { ProgressWindow } from "./progress.js";
import { ReportScreen } from "./report.js";
import { uploads, useImportServer } from "./server.js";

/** 가져오기 진행 창(docs/SCREENS.md §7). 로그인한 화면이면 어디서나 떠 있다. */
export function ImportProgress() {
  const [attempt, setAttempt] = useState(0);
  // 로그아웃하면 이 부품이 사라진다.
  useEffect(() => () => uploads.reset(), []);
  return <ProgressWindow key={attempt} onRetry={() => setAttempt(attempt + 1)} />;
}

export interface ImportReportProps {
  importId: Id<"imports">;
}

/** 가져오기 보고서(docs/SCREENS.md §8). 실패한 구독은 다시 붙어야 새로 받으므로, 다시 시도하면 화면을 새로 만든다. */
export function ImportReport({ importId }: ImportReportProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <ReportScreen
      importId={importId}
      isRetry={attempt > 0}
      key={`${importId} ${attempt}`}
      onRetry={() => setAttempt(attempt + 1)}
    />
  );
}

/** 고른 파일로 가져오기를 시작한다. 진행은 `ImportProgress` 가 보인다. */
export function useStartImport(): StartImport {
  const server = useImportServer();
  return useCallback((files) => uploads.start(files, server), [server]);
}
