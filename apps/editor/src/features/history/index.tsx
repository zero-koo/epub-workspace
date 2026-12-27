import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookSession, PanelProps } from "../../contracts.js";

export interface HistoryProps extends PanelProps {
  book: BookSession;
  /** 지금 연 챕터가 아닐 수 있다. */
  chapterId: Id<"chapters">;
}

/** 버전 기록(docs/SCREENS.md §12). */
export function History(_props: HistoryProps) {
  return null;
}
