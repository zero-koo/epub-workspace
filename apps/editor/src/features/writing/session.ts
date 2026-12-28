import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { BookSession } from "../../contracts.js";
import { notify } from "../../ui/notices.js";
import { type Book, type ChapterView, createBook } from "./book.js";
import { convexServer } from "./server.js";
import type { WritingWindow } from "./windows.js";

interface OpenSession {
  book: BookSession;
  view: ChapterView;
  images: Book["images"];
  retry: () => void;
  /** 이 기기에 글을 남길 수 있다. */
  hasLocalBackup: boolean;
}

/** 화면을 떠나도 저장하지 못한 챕터가 남아 있을 수 있어 화면 밖에 둔다. 돌아오면 이어서 쓴다. */
const books = new Map<Id<"projects">, Book>();

/** 작가가 로그아웃하면 부른다. 저장하지 못한 글이 이 탭의 메모리에 남아 다음 사람에게 보이지 않게 한다. */
export function forgetBooks(): void {
  for (const book of books.values()) {
    book.discard();
  }
  books.clear();
}

/** 책을 휴지통으로 옮기기 전에 부른다. 옮긴 뒤에는 저장할 곳이 없다. 보내지 못한 글은 이 기기에 남는다. */
export async function saveBook(projectId: Id<"projects">): Promise<void> {
  await books.get(projectId)?.flushAll();
}

const LOADING: ChapterView = { kind: "loading" };

/** 열려 있는 책. 챕터를 옮기면 앞 챕터를 저장하고 새 챕터를 연다. */
export function useBookSession(
  projectId: Id<"projects">,
  chapterId: Id<"chapters"> | null,
  /** 책에 있는 챕터. 아직 받지 못했으면 `undefined` 다. */
  chapters: readonly { _id: Id<"chapters"> }[] | undefined,
  openWindow: (window: WritingWindow) => void,
): OpenSession {
  const opened = useOpenBook(projectId);
  const [hasLocalBackup, setHasLocalBackup] = useState(true);
  const {
    statuses,
    view: latest,
    chapterId: shownId,
  } = useSyncExternalStore(opened.subscribe, opened.current);
  // 주소가 먼저 바뀐다. 그 사이에 앞 챕터의 원고를 새 챕터의 것으로 보이지 않는다.
  const view = shownId === chapterId ? latest : LOADING;
  const current = view.kind === "open" ? view.chapter.session() : null;

  useEffect(() => opened.show(chapterId), [opened, chapterId]);
  useEffect(() => () => opened.show(null), [opened]);

  useEffect(() => {
    if (chapters !== undefined) {
      opened.keepOnly(chapters.map(({ _id }) => _id));
    }
  }, [opened, chapters]);

  const { isAuthenticated } = useConvexAuth();
  useEffect(() => {
    if (isAuthenticated) {
      opened.wake();
    }
  }, [opened, isAuthenticated]);

  const book = useMemo<BookSession>(
    () => ({
      ...{ projectId, current, statuses },
      flushAll: opened.flushAll,
      openHistory: (id) => openWindow({ kind: "history", chapterId: id }),
      openBookInfo: () => openWindow({ kind: "bookInfo" }),
      openExport: () => openWindow({ kind: "export" }),
      setLocalBackup: (state) => setHasLocalBackup(state === "on"),
    }),
    [projectId, current, statuses, opened, openWindow],
  );
  return { book, view, images: opened.images, retry: opened.retry, hasLocalBackup };
}

function useOpenBook(projectId: Id<"projects">): Book {
  const convex = useConvex();
  return useMemo(() => {
    const opened =
      books.get(projectId) ??
      createBook({
        server: convexServer(convex),
        onReloaded: () => notify("다른 곳에서 저장한 글을 불러왔습니다."),
      });
    books.set(projectId, opened);
    return opened;
  }, [projectId, convex]);
}
