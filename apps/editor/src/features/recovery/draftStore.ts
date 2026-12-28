/** 이 기기의 기록을 두는 곳. IndexedDB 는 여기서만 연다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { Draft, DraftKey } from "./draft.js";

const DATABASE = "epub-drafts";
const DRAFTS = "drafts";
const BY_AGE = "by_writtenAt";
/** 함께 쓰는 컴퓨터에 원고가 남지 않게 한다(docs/SCREENS.md §9.6). */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

type UserId = Id<"users">;

export type DraftNews =
  /** 작가가 기록 하나에 답했다. */
  | { kind: "answered" }
  /** 로그아웃한다. 이 작가의 글을 더 남기지 않는다. */
  | { kind: "forgotten"; userId: UserId };

export interface DraftStore {
  /** 사생활 보호 창처럼 저장 공간을 열 수 없으면 거짓이다. 그러면 남은 글도 없다. */
  canOpen: () => Promise<boolean>;
  /** 30일이 지난 기록을 지우고, 이 작가의 기록을 최근 것부터 준다. */
  list: (userId: UserId) => Promise<Draft[]>;
  /** 로그아웃한 작가의 글이면 남기지 않는다. */
  put: (draft: Draft) => Promise<void>;
  remove: (key: DraftKey) => Promise<void>;
  forget: (userId: UserId) => Promise<void>;
  /** 이 탭과 다른 탭에 알린다. 자동 저장이 기록을 지울 때마다 부르지 않는다. */
  tell: (news: DraftNews) => void;
  listen: (listener: (news: DraftNews) => void) => () => void;
}

interface Schema extends DBSchema {
  [DRAFTS]: {
    key: [string, string, string];
    value: Draft;
    indexes: { [BY_AGE]: number };
  };
}

export function idbDraftStore(): DraftStore {
  let opening: Promise<IDBPDatabase<Schema>> | null = null;
  const listeners = new Set<(news: DraftNews) => void>();
  const channel = new BroadcastChannel(DATABASE);

  /** 로그아웃한 작가. 그 앞에 시작한 되살리기가 뒤늦게 글을 남기지 않게 한다. */
  const forgotten = new Set<UserId>();

  const reopen = () => {
    opening = null;
  };
  const open = async () => {
    opening ??= openDB<Schema>(DATABASE, 1, {
      upgrade: (db) => {
        db.createObjectStore(DRAFTS, { keyPath: ["userId", "chapterId", "tabId"] }).createIndex(
          BY_AGE,
          "writtenAt",
        );
      },
      terminated: reopen,
    });
    try {
      return await opening;
    } catch (error) {
      reopen();
      throw error;
    }
  };

  const hear = (news: DraftNews) => {
    if (news.kind === "forgotten") {
      forgotten.add(news.userId);
    }
    for (const listener of listeners) {
      listener(news);
    }
  };
  channel.addEventListener("message", ({ data }: MessageEvent<DraftNews>) => hear(data));

  return {
    canOpen: async () => {
      try {
        await open();
        return true;
      } catch {
        return false;
      }
    },
    list: async (userId) => {
      const tx = (await open()).transaction(DRAFTS, "readwrite");
      const { store } = tx;
      const expired = await store
        .index(BY_AGE)
        .getAllKeys(IDBKeyRange.upperBound(Date.now() - KEPT_MS));
      await Promise.all(expired.map((key) => store.delete(key)));
      const drafts = await store.getAll(allOf(userId));
      await tx.done;
      return drafts.toSorted((a, b) => b.writtenAt - a.writtenAt);
    },
    put: async (draft) => {
      const db = await open();
      if (!forgotten.has(draft.userId)) {
        await db.put(DRAFTS, draft);
      }
    },
    remove: async ({ userId, chapterId, tabId }) => {
      await (await open()).delete(DRAFTS, [userId, chapterId, tabId]);
    },
    forget: async (userId) => {
      await (await open()).delete(DRAFTS, allOf(userId));
    },
    tell: (news) => {
      channel.postMessage(news);
      hear(news);
    },
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 열쇠가 `userId` 로 시작하는 것 전부. 배열은 어떤 글자보다도 뒤에 온다. */
const allOf = (userId: UserId): IDBKeyRange => IDBKeyRange.bound([userId], [userId, []]);
