import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookSession } from "../../contracts.js";

export interface ManuscriptProps {
  book: BookSession;
  chapterId: Id<"chapters">;
  at?: string | undefined;
}

/** 원고(docs/SCREENS.md §9.2). */
export function Manuscript(_props: ManuscriptProps) {
  return null;
}
