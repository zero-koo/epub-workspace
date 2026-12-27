import type { Id } from "@epub/backend/convex/_generated/dataModel.js";

export interface WritingProps {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  /** 커서를 옮길 자리. 가져오기 경고의 `location` 이다(`"3.0.1"`). */
  at?: string | undefined;
}

/** 집필 화면(docs/SCREENS.md §9). */
export function Writing(_props: WritingProps) {
  return null;
}
