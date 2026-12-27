import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Editor } from "@tiptap/core";
import type { PanelProps } from "../../contracts.js";

export interface ImagesProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 이미지 서랍(docs/SCREENS.md §14). */
export function Images(_props: ImagesProps) {
  return null;
}
