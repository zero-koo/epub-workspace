import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useState } from "react";
import { formatCount } from "../../lib/format.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { Button } from "../../ui/button.js";
import { Failure, Loading, Skeleton } from "../../ui/states.js";
import type { Validation } from "./exportRow.js";

function summaryOf({ status, errors, warnings }: Validation): string {
  switch (status) {
    case "pass":
      return warnings === 0
        ? "표준 검사 통과"
        : `표준 검사 통과 · 참고할 것 ${formatCount(warnings)}건`;
    case "fail":
      return `표준에 어긋난 곳 ${formatCount(errors)}건`;
    case "failed-to-run":
      return "표준 검사를 하지 못함";
    case "skipped-by-user":
      return "표준 검사 안 함";
    case "skipped-rate-limited":
      return "오늘 검사 횟수를 다 써서 검사하지 않음";
    default:
      return status satisfies never;
  }
}

const COLORS: Partial<Record<Validation["status"], string>> = {
  pass: "text-success",
  fail: "text-danger",
};

interface ValidationResultProps {
  exportId: Id<"exports">;
  validation: Validation;
}

/** 표준 검사의 결과 한 줄과, 펼치면 나오는 문제 목록(docs/SCREENS.md §13.2). */
export function ValidationResult({ exportId, validation }: ValidationResultProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { status, errors, warnings } = validation;
  return (
    <div className="flex flex-col items-start gap-1">
      <p className={COLORS[status] ?? "text-muted"}>{summaryOf(validation)}</p>
      {status === "fail" && (
        <p className="text-muted">책은 받을 수 있지만 일부 앱에서 열리지 않을 수 있습니다.</p>
      )}
      {errors + warnings > 0 && (
        <div className="-ml-3">
          <Button
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded(!isExpanded)}
            variant="quiet"
          >
            {isExpanded ? "접기" : "자세히"}
          </Button>
        </div>
      )}
      {isExpanded ? <Issues exportId={exportId} /> : null}
    </div>
  );
}

const SEVERITIES = {
  fatal: "오류",
  error: "오류",
  warning: "경고",
  info: "참고",
  usage: "참고",
} as const;

function Issues({ exportId }: { exportId: Id<"exports"> }) {
  const { value, error, retry } = useLiveQuery(api.exports.get, { exportId });
  if (error !== null) {
    return <Failure message="문제 목록을 불러오지 못했습니다." onRetry={retry} />;
  }
  if (value?.progress.status !== "done") {
    return (
      <Loading label="문제 목록을 불러오는 중">
        <Skeleton className="h-10 w-80 max-w-full" />
      </Loading>
    );
  }
  const { issues, omittedIssues } = value.progress.validation;
  return (
    <>
      <ul aria-label="문제 목록" className="mt-1 flex w-full flex-col gap-2">
        {issues.map(({ severity, code, message, path, line }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 끝난 검사의 목록은 바뀌지 않고, 같은 문제가 두 번 올 수 있다
          <li className="wrap-anywhere text-status" key={index}>
            <p>
              <span className="font-semibold">{SEVERITIES[severity]}</span> {code}
            </p>
            <p lang="en">{message}</p>
            {path !== undefined && (
              <p className="text-muted">{line === undefined ? path : `${path}:${line}`}</p>
            )}
          </li>
        ))}
      </ul>
      {omittedIssues > 0 && (
        <p className="text-muted">이 밖에 {formatCount(omittedIssues)}건이 더 있습니다.</p>
      )}
    </>
  );
}
