import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useMemo, useState } from "react";
import type { BookSession } from "../../contracts.js";
import type { WritingWindow } from "./windows.js";

interface OpenSession {
  book: BookSession;
  /** 이 기기에 글을 남길 수 있다. */
  hasLocalBackup: boolean;
}

/** 열려 있는 책. 아직 원고가 없어 `current` 는 언제나 `null` 이고 저장할 것도 없다. */
export function useBookSession(
  projectId: Id<"projects">,
  openWindow: (window: WritingWindow) => void,
): OpenSession {
  const [hasLocalBackup, setHasLocalBackup] = useState(true);
  const book = useMemo<BookSession>(
    () => ({
      projectId,
      current: null,
      statuses: new Map(),
      flushAll: () => Promise.resolve({ unsaved: [] }),
      openHistory: (chapterId) => openWindow({ kind: "history", chapterId }),
      openBookInfo: () => openWindow({ kind: "bookInfo" }),
      openExport: () => openWindow({ kind: "export" }),
      setLocalBackup: (state) => setHasLocalBackup(state === "on"),
    }),
    [projectId, openWindow],
  );
  return { book, hasLocalBackup };
}
