/**
 * 서버가 아직 받지 않은 글을 이 기기에 비춘다(docs/ARCHITECTURE.md §9.2). 화면을 떠나도 저장하지 못한 챕터는 살아 있으므로
 * 이것도 화면 밖에 있다.
 */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { CHAPTER_SCHEMA_VERSION } from "@epub/chapter";
import type { ChapterSession, SaveStatus } from "../../contracts.js";
import type { Draft } from "./draft.js";
import type { DraftStore } from "./draftStore.js";
import type { Tabs } from "./tabs.js";

type ChapterId = Id<"chapters">;

/** 이보다 오래 밀렸다가 이어지면 센다(docs/SCREENS.md §15). */
const DELAY_COUNTED_MS = 30_000;
const COUNT_AT_MOST_EVERY_MS = 5 * 60_000;

/** 기록에 함께 담는 것. `title` 은 서버의 제목이다. */
export type DraftContext = Pick<Draft, "bookTitle" | "language" | "projectId" | "title" | "userId">;

export interface DelayedSaves {
  chapters: number;
  oldestMs: number;
}

export type Backup = "on" | "off";

export interface Recorder {
  /** 보이는 챕터를 비춘다. 세션이나 제목이 바뀔 때마다 부른다. */
  follow: (session: ChapterSession, context: DraftContext) => void;
  /** 저장 상태가 바뀌었다. 저장된 챕터의 기록을 지운다. */
  settle: (statuses: ReadonlyMap<ChapterId, SaveStatus>) => void;
  /** 이 탭에 서버가 아직 받지 않은 글이 있다. */
  hasUnsaved: () => boolean;
  /** 이 기기에 남길 수 있는지. */
  backup: () => Backup;
  subscribe: (listener: () => void) => () => void;
  /** 저장할 곳이 없어진 챕터의 글에 작가가 답했거나, 작가가 그 챕터를 지웠다. 다시 고치기 전에는 남기지 않는다. */
  release: (chapterId: ChapterId) => void;
  /** 로그아웃한다. 이 페이지에서는 더 남기지 않는다. */
  stop: () => void;
  isStopped: () => boolean;
}

interface Mirror {
  session: ChapterSession;
  context: DraftContext;
  isBodyUnsaved: boolean;
  /** 마지막으로 안 상태. 끊긴 뒤에 고치면 상태가 그대로라 `settle` 이 불리지 않는다. */
  status: SaveStatus;
  /** 저장이 밀리기 시작한 때. */
  delayedSince: number | null;
  isWriting: boolean;
  /** 쓰는 동안 또 바뀌었다. */
  isBehind: boolean;
  /** 마지막으로 쓰거나 지우다 실패했다. */
  hasFailed: boolean;
}

export interface RecorderOptions {
  store: DraftStore;
  tabs: Tabs;
  onDelayed: (delayed: DelayedSaves) => void;
}

export function createRecorder({ store, tabs, onDelayed }: RecorderOptions): Recorder {
  const mirrors = new Map<ChapterId, Mirror>();
  const listeners = new Set<() => void>();
  let backup: Backup = "on";
  let isStopped = false;
  /** 저장 공간을 열지 못했다. */
  let isBlocked = false;
  let countedAt = Number.NEGATIVE_INFINITY;

  const hasUnsaved = () => [...mirrors.values()].some(isUnsaved);

  const askBeforeLeaving = (event: BeforeUnloadEvent) => {
    if (hasUnsaved()) {
      event.preventDefault();
    }
  };
  const showBackup = () => {
    const isOff =
      isStopped || isBlocked || [...mirrors.values()].some(({ hasFailed }) => hasFailed);
    const next = isOff ? "off" : "on";
    if (next === backup) {
      return;
    }
    backup = next;
    if (backup === "off") {
      globalThis.addEventListener("beforeunload", askBeforeLeaving);
    } else {
      globalThis.removeEventListener("beforeunload", askBeforeLeaving);
    }
    for (const listener of listeners) {
      listener();
    }
  };

  const writeOnce = async (mirror: Mirror) => {
    await tabs.claim();
    if (isStopped) {
      return;
    }
    if (isUnsaved(mirror)) {
      await store.put(draftOf(mirror, tabs.id));
    } else {
      const { session, context } = mirror;
      await store.remove({
        userId: context.userId,
        chapterId: session.chapterId,
        tabId: tabs.id,
      });
    }
  };

  /** 한 번에 하나씩 쓴다. 쓰는 동안 바뀐 것은 끝난 뒤에 마지막 글만 쓴다. */
  const write = async (mirror: Mirror): Promise<void> => {
    if (mirror.isWriting) {
      mirror.isBehind = true;
      return;
    }
    mirror.isWriting = true;
    mirror.isBehind = false;
    try {
      await writeOnce(mirror);
      mirror.hasFailed = false;
      isBlocked = false;
    } catch {
      mirror.hasFailed = true;
    }
    showBackup();
    mirror.isWriting = false;
    if (mirror.isBehind) {
      await write(mirror);
    }
  };

  const markSaved = (mirror: Mirror) => {
    mirror.isBodyUnsaved = false;
    void write(mirror);
  };

  const forgetUnsaved = (mirror: Mirror) => {
    mirror.session = { ...mirror.session, titleDraft: null };
    markSaved(mirror);
  };

  const countDelay = () => {
    const now = Date.now();
    const delays = [...mirrors.values()]
      .flatMap(({ delayedSince }) => (delayedSince === null ? [] : now - delayedSince))
      .filter((delay) => delay > DELAY_COUNTED_MS);
    if (delays.length > 0 && now - countedAt >= COUNT_AT_MOST_EVERY_MS) {
      countedAt = now;
      onDelayed({ chapters: delays.length, oldestMs: Math.max(...delays) });
    }
  };
  const followDelay = (mirror: Mirror) => {
    const { kind } = mirror.status;
    if (kind === "offline" || kind === "retrying") {
      if (isUnsaved(mirror)) {
        mirror.delayedSince ??= Date.now();
      }
    } else if (mirror.delayedSince !== null) {
      countDelay();
      mirror.delayedSince = null;
    }
  };

  const start = (session: ChapterSession, context: DraftContext): Mirror => {
    const { editor, chapterId } = session;
    const mirror: Mirror = {
      ...{ session, context, status: session.status },
      ...{
        isBodyUnsaved: false,
        delayedSince: null,
        isWriting: false,
        isBehind: false,
        hasFailed: false,
      },
    };
    let seen = editor.state.doc;
    editor.on("update", () => {
      if (editor.state.doc !== seen) {
        seen = editor.state.doc;
        mirror.isBodyUnsaved = true;
        followDelay(mirror);
        void write(mirror);
      }
    });
    editor.on("destroy", () => {
      // 저장할 챕터가 없어진 글이다(`features/writing/book.ts`). 답할 때까지 이 기기의 기록이 하나뿐인 사본이다.
      const isLeftBehind =
        isUnsaved(mirror) && mirror.session.isUnsaved() && !(isStopped || mirror.hasFailed);
      mirror.status = { kind: "saved", savedAt: null };
      followDelay(mirror);
      if (isLeftBehind) {
        return;
      }
      forgetUnsaved(mirror);
      if (mirrors.get(chapterId) === mirror) {
        mirrors.delete(chapterId);
      }
    });
    mirrors.set(chapterId, mirror);
    // 이 기기에 남길 수 있는지 첫 글자를 치기 전에 안다.
    store.list(context.userId).catch(() => {
      isBlocked = true;
      showBackup();
    });
    return mirror;
  };

  return {
    follow: (session, context) => {
      const known = mirrors.get(session.chapterId);
      const mirror = known?.session.editor === session.editor ? known : start(session, context);
      const before = mirror.session;
      const isChanged =
        before.baseVersion !== session.baseVersion || before.titleDraft !== session.titleDraft;
      mirror.session = session;
      // 로그인이 풀린 사이 다른 작가가 로그인해도 글은 쓴 사람의 것이다.
      mirror.context = { ...context, userId: mirror.context.userId };
      if (isChanged) {
        followDelay(mirror);
        void write(mirror);
      }
    },
    settle: (statuses) => {
      for (const [chapterId, mirror] of mirrors) {
        const status = statuses.get(chapterId);
        if (status !== undefined) {
          mirror.status = status;
          followDelay(mirror);
        }
        if (status?.kind === "saved" && mirror.isBodyUnsaved) {
          markSaved(mirror);
        }
      }
    },
    hasUnsaved,
    backup: () => backup,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    release: (chapterId) => {
      const mirror = mirrors.get(chapterId);
      if (mirror !== undefined) {
        forgetUnsaved(mirror);
      }
    },
    stop: () => {
      isStopped = true;
      showBackup();
    },
    isStopped: () => isStopped,
  };
}

const isUnsaved = ({ isBodyUnsaved, session }: Mirror): boolean =>
  isBodyUnsaved || session.titleDraft !== null;

const draftOf = ({ session, context }: Mirror, tabId: string): Draft => ({
  ...context,
  ...{ tabId, chapterId: session.chapterId, baseVersion: session.baseVersion },
  title: session.titleDraft ?? context.title,
  isTitleUnsaved: session.titleDraft !== null,
  doc: JSON.stringify(session.editor.state.doc.toJSON()),
  docSchemaVersion: CHAPTER_SCHEMA_VERSION,
  writtenAt: Date.now(),
});
