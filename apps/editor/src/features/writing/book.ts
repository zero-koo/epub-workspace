/**
 * 열어 둔 책 하나(docs/SCREENS.md §9.4). 챕터를 옮기거나 화면을 떠나도 저장하지 못한 챕터는 저장될 때까지 붙들고 있는다.
 */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { ChapterError } from "@epub/chapter";
import type { SaveStatus, UnsavedChapter } from "../../contracts.js";
import { errorCode } from "../../lib/messages.js";
import type { StoredBody } from "./body.js";
import { createImageUrls, type ImageUrls } from "./imageUrls.js";
import { type OpenChapter, openChapter } from "./openChapter.js";
import type { WritingServer } from "./server.js";

type ChapterId = Id<"chapters">;

/** 원고 자리에 보일 것(docs/SCREENS.md §9.7). */
export type ChapterView =
  | { kind: "loading" }
  | { kind: "open"; chapter: OpenChapter }
  | { kind: "failed" }
  /** 이 화면보다 새 버전의 편집기에서 쓴 글이다. */
  | { kind: "newer" }
  /** 지웠거나 남의 것이다. */
  | { kind: "missing" };

/** 바뀔 때마다 새 객체다. */
export interface BookSnapshot {
  chapterId: ChapterId | null;
  view: ChapterView;
  statuses: ReadonlyMap<ChapterId, SaveStatus>;
}

export interface Book {
  images: ImageUrls;
  current: () => BookSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** 이 챕터를 보인다. `null` 이면 아무것도 보이지 않는다. 앞 챕터의 고친 것은 바로 보낸다. */
  show: (chapterId: ChapterId | null) => void;
  /** 못 연 챕터를 다시 연다. */
  retry: () => void;
  flushAll: () => Promise<{ unsaved: UnsavedChapter[] }>;
  /** 고친 것을 모두 바로 보낸다. */
  hurry: () => void;
  /** 네트워크나 로그인이 돌아왔다. */
  wake: () => void;
  /**
   * 책에 남아 있는 챕터를 알린다. 지운 챕터는 저장할 곳이 없으니 닫는다. 저장하지 못한 글은 이 기기의 기록에
   * 남아 되살릴지 묻는다(`features/recovery`). 보고 있는 챕터는 다른 곳에서 지웠을 수 있어
   * 옮길 때까지 글을 남긴다.
   */
  keepOnly: (chapterIds: readonly ChapterId[]) => void;
  /** 저장하지 못한 글까지 버린다. */
  discard: () => void;
}

export interface BookOptions {
  server: WritingServer;
  onReloaded: () => void;
}

export function createBook({ server, onReloaded }: BookOptions): Book {
  const images = createImageUrls(server.getImageUrls);
  /** 보이는 챕터와, 옮긴 뒤에도 아직 저장되지 않은 챕터. */
  const chapters = new Map<ChapterId, OpenChapter>();
  const listeners = new Set<() => void>();
  let snapshot: BookSnapshot = { chapterId: null, view: { kind: "loading" }, statuses: new Map() };
  /** 챕터를 연 횟수. 늦게 온 옛 답을 버린다. */
  let turns = 0;
  /** 책의 챕터 목록. 받기 전에는 `null` 이고 아무것도 버리지 않는다. */
  let existing: ReadonlySet<ChapterId> | null = null;
  let stopWatching: (() => void) | undefined;

  const isDeleted = (chapterId: ChapterId) => existing !== null && !existing.has(chapterId);

  /** 보이지 않는 챕터 가운데 다 저장된 것과 지운 것을 닫는다. */
  const closeDone = (shownId: ChapterId | null) => {
    for (const [chapterId, chapter] of chapters) {
      if (chapterId !== shownId && (!chapter.isUnsaved() || isDeleted(chapterId))) {
        chapters.delete(chapterId);
        chapter.close();
      }
    }
  };

  const publish = (change: Partial<BookSnapshot> = {}) => {
    const next = { ...snapshot, ...change };
    const latest = new Map(next.statuses);
    for (const [chapterId, chapter] of chapters) {
      latest.set(chapterId, chapter.session().status);
    }
    closeDone(next.chapterId);
    const statuses = new Map<ChapterId, SaveStatus>(
      [...latest]
        .filter(([chapterId]) => chapterId === next.chapterId || !isDeleted(chapterId))
        .map(([chapterId, status]): [ChapterId, SaveStatus] => [
          chapterId,
          // 닫은 챕터에는 저장할 것이 없으니 끊긴 것은 상관없다.
          chapters.has(chapterId) || status.kind !== "offline"
            ? status
            : { kind: "saved", savedAt: null },
        ]),
    );
    snapshot = { ...next, statuses };
    if (chapters.size === 0 && next.chapterId === null) {
      stopWatching?.();
      stopWatching = undefined;
    }
    for (const listener of listeners) {
      listener();
    }
  };

  const load = async (chapterId: ChapterId) => {
    turns += 1;
    const turn = turns;
    publish({ chapterId, view: { kind: "loading" } });
    let view: ChapterView;
    try {
      const body = await server.getBody(chapterId);
      if (turn !== turns) {
        return;
      }
      view = open(chapterId, body);
    } catch (error) {
      view = viewOf(error);
    }
    if (turn === turns) {
      publish({ view });
    }
  };

  const open = (chapterId: ChapterId, body: StoredBody): ChapterView => {
    const chapter = openChapter({
      ...{ chapterId, body, server, images },
      onChange: () => publish(),
      onReloaded: () => {
        if (snapshot.chapterId === chapterId) {
          onReloaded();
        }
      },
    });
    chapters.set(chapterId, chapter);
    return { kind: "open", chapter };
  };

  const hurry = () => {
    for (const chapter of chapters.values()) {
      chapter.hurry();
    }
  };
  const retry = () => {
    if (snapshot.chapterId !== null) {
      void load(snapshot.chapterId);
    }
  };
  const wake = () => {
    images.retry();
    for (const chapter of chapters.values()) {
      chapter.wake();
    }
    if (snapshot.view.kind === "failed" && server.isOnline()) {
      retry();
    }
  };

  const watch = () => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        hurry();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    // 요청이 오갈 때도 불린다. 그때마다 깨우면 실패한 저장 둘이 서로를 깨워 쉬지 않고 다시 보낸다.
    let wasOnline = server.isOnline();
    const stopConnection = server.watchConnection(() => {
      const isOnline = server.isOnline();
      if (isOnline !== wasOnline) {
        wasOnline = isOnline;
        wake();
      }
    });
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      stopConnection();
    };
  };

  return {
    images,
    current: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show: (chapterId) => {
      if (chapterId === snapshot.chapterId) {
        return;
      }
      hurry();
      if (chapterId !== null) {
        stopWatching ??= watch();
      }
      const chapter = chapterId === null ? undefined : chapters.get(chapterId);
      if (chapterId === null || chapter !== undefined) {
        turns += 1;
        publish({
          chapterId,
          view: chapter === undefined ? { kind: "loading" } : { kind: "open", chapter },
        });
      } else {
        void load(chapterId);
      }
    },
    retry,
    flushAll: async () => {
      const results = await Promise.all(
        [...chapters].map(async ([chapterId, chapter]) => ({
          chapterId,
          reason: await chapter.session().flush(),
        })),
      );
      return {
        unsaved: results.filter((result): result is UnsavedChapter => result.reason !== "saved"),
      };
    },
    hurry,
    wake,
    keepOnly: (chapterIds) => {
      existing = new Set(chapterIds);
      publish();
    },
    discard: () => {
      turns += 1;
      for (const chapter of chapters.values()) {
        chapter.close();
      }
      chapters.clear();
      publish({ chapterId: null, view: { kind: "loading" } });
    },
  };
}

function viewOf(error: unknown): ChapterView {
  if (error instanceof ChapterError && error.code === "newer-schema-version") {
    return { kind: "newer" };
  }
  const code = errorCode(error);
  // 주소의 id 가 챕터의 id 모양이 아니면 `invalid-arguments` 다.
  const isMissing = code === "not-found" || code === "invalid-arguments";
  return { kind: isMissing ? "missing" : "failed" };
}
