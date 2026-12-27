import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookSession } from "../../contracts.js";

export interface ChapterListProps {
  book: BookSession;
  chapterId: Id<"chapters">;
}

/** 챕터 목록(docs/SCREENS.md §10). */
export function ChapterList(_props: ChapterListProps) {
  return null;
}
