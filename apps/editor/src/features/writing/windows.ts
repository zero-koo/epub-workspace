import type { Id } from "@epub/backend/convex/_generated/dataModel.js";

/** 집필 화면 위에 뜨는 창과 서랍. 한 번에 하나만 열린다. 주소가 없다(docs/SCREENS.md §1). */
export type WritingWindow =
  /** 좁은 창에서 챕터 목록과 레일이 들어가는 왼쪽 서랍. */
  | { kind: "chapters" }
  | { kind: "bookInfo" }
  | { kind: "bookStyle" }
  | { kind: "export" }
  | { kind: "images" }
  | { kind: "keepVersion" }
  | { kind: "history"; chapterId: Id<"chapters"> }
  | { kind: "shortcuts" };

/** 레일 옆의 창. 원고를 막지 않아 위의 창과 함께 떠 있을 수 있다. */
export type SidePanel = "find" | "clips" | "stats";
