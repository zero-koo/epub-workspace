import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Editor } from "@tiptap/core";
import type { PanelProps } from "../../contracts.js";

export interface FindProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 찾기(docs/SCREENS.md §9.8). */
export function Find(_props: FindProps) {
  return null;
}
