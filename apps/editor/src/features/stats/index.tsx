import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Editor } from "@tiptap/core";
import type { PanelProps } from "../../contracts.js";

export interface StatsProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 통계(docs/SCREENS.md §9.9). */
export function Stats(_props: StatsProps) {
  return null;
}
