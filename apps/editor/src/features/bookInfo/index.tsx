import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { PanelProps } from "../../contracts.js";

export interface BookInfoProps extends PanelProps {
  projectId: Id<"projects">;
}

/** 책 정보 서랍(docs/SCREENS.md §13.1). */
export function BookInfo(_props: BookInfoProps) {
  return null;
}
