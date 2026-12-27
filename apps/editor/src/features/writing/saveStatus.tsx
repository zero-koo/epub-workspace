import { useEffect, useState } from "react";
import type { SaveStatus } from "../../contracts.js";
import { formatSaveAge } from "../../lib/format.js";

const SECOND = 1000;

/** 저장 상태의 글(docs/SCREENS.md §9.4). `age` 는 저절로 바뀌므로 읽어 주지 않는다. */
export function saveStatusText(status: SaveStatus, now: number): { text: string; age?: string } {
  switch (status.kind) {
    case "saved":
      return status.savedAt === null
        ? { text: "저장됨" }
        : { text: "저장됨", age: formatSaveAge(status.savedAt, now) };
    case "saving":
      return { text: "저장 중" };
    case "offline":
      return { text: "오프라인 · 이 기기에 보관 중" };
    case "retrying":
      return { text: "저장하지 못함 · 다시 시도하는 중" };
    case "stale":
      return { text: "저장 멈춤 · 다른 곳에서 바뀜" };
    case "rejected":
      return {
        text:
          status.code === "body-too-large" || status.code === "text-too-long"
            ? "저장할 수 없음 · 챕터가 너무 깁니다"
            : "저장할 수 없음",
      };
  }
}

const isTrouble = ({ kind }: SaveStatus): boolean =>
  kind === "retrying" || kind === "stale" || kind === "rejected";

export function SaveStatusText({ status }: { status: SaveStatus }) {
  const now = useNow();
  const { text, age } = saveStatusText(status, now);
  return (
    <span className={isTrouble(status) ? "text-warning" : "text-muted"}>
      {text}
      {age !== undefined && <span aria-hidden={true}> · {age}</span>}
    </span>
  );
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), SECOND);
    return () => clearInterval(timer);
  }, []);
  return now;
}
