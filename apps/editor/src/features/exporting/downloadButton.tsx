import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Button } from "../../ui/button.js";
import type { Download } from "./download.js";

interface DownloadButtonProps {
  exportId: Id<"exports">;
  download: Download;
  isPrimary?: boolean;
  /** 어느 파일인지 말하는 글의 id. */
  describedBy?: string;
}

export function DownloadButton({
  exportId,
  download: { step, start },
  isPrimary = false,
  describedBy,
}: DownloadButtonProps) {
  const isReceiving = step.kind === "receiving";
  const isMine = isReceiving && step.exportId === exportId;
  return (
    <Button
      aria-describedby={describedBy}
      disabled={isReceiving && !isMine}
      isPending={isMine}
      onClick={() => start(exportId)}
      variant={isPrimary ? "primary" : "secondary"}
    >
      {isMine ? receivingText(step.percent) : "내려받기"}
    </Button>
  );
}

const receivingText = (percent: number | null): string =>
  percent === null ? "내려받는 중" : `내려받는 중 ${percent}%`;

/** 이 파일을 받지 못했을 때 버튼 아래에 남는 글. */
export function DownloadProblem({
  exportId,
  download: { step },
}: Pick<DownloadButtonProps, "download" | "exportId">) {
  if (!("exportId" in step) || step.exportId !== exportId) {
    return null;
  }
  if (step.kind === "refused") {
    return (
      <p className="text-danger" role="alert">
        {step.message}
      </p>
    );
  }
  return step.kind === "opened" ? (
    <p role="alert">
      책 제목으로 받지 못해 파일을 바로 열었습니다. 내려받기가 시작되지 않으면{" "}
      <a className="underline" href={step.url} rel="noopener noreferrer" target="_blank">
        파일 열기
      </a>
      를 눌러 주세요.
    </p>
  ) : null;
}
