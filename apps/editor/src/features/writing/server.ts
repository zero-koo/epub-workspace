/** 집필 화면이 서버에 하는 일. 테스트는 이 자리에 가짜 서버를 넣는다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { SaveResult } from "@epub/backend/convex/chapters.js";
import type { PublicErrorCode } from "@epub/backend/convex/lib/publicErrors.js";
import type { ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import { errorCode } from "../../lib/messages.js";
import { SaveRejected } from "./autosaver.js";
import type { StoredBody } from "./body.js";

type ChapterId = Id<"chapters">;

export interface WritingServer {
  getBody: (chapterId: ChapterId) => Promise<StoredBody>;
  /** 서버가 받지 않는 글이면 `SaveRejected` 를 던진다. `rename` 도 같다. */
  save: (edit: { chapterId: ChapterId; doc: string; baseVersion: number }) => Promise<SaveResult>;
  rename: (chapterId: ChapterId, title: string) => Promise<void>;
  /** 현재 버전 번호를 구독한다. 읽지 못하는 동안에는 부르지 않는다. */
  watchVersion: (chapterId: ChapterId, listener: (version: number) => void) => () => void;
  getImageUrls: (assetIds: string[]) => Promise<string[]>;
  isOnline: () => boolean;
  /** `isOnline` 이 바뀌었을 수 있을 때 부른다. 바뀌지 않았어도 부른다. */
  watchConnection: (listener: () => void) => () => void;
}

export function convexServer(convex: ConvexReactClient): WritingServer {
  return {
    getBody: (chapterId) => convex.query(api.chapters.getBody, { chapterId }),
    save: (edit) => rejecting(convex.mutation(api.chapters.save, edit)),
    rename: async (chapterId, title) => {
      await rejecting(convex.mutation(api.chapters.rename, { chapterId, title }));
    },
    watchVersion: (chapterId, listener) => {
      const watch = convex.watchQuery(api.chapters.currentVersion, { chapterId });
      const read = () => {
        const version = versionOf(() => watch.localQueryResult());
        if (version !== undefined) {
          listener(version);
        }
      };
      const stop = watch.onUpdate(read);
      read();
      return stop;
    },
    getImageUrls: (assetIds) =>
      convex.action(api.assets.getUrls, { assetIds: assetIds as Id<"assets">[] }),
    // WebSocket 은 끊긴 것을 늦게 안다. 브라우저가 먼저 아는 때가 있다.
    isOnline: () => navigator.onLine && convex.connectionState().isWebSocketConnected,
    watchConnection: (listener) => {
      const stop = convex.subscribeToConnectionState(listener);
      globalThis.addEventListener("online", listener);
      globalThis.addEventListener("offline", listener);
      return () => {
        stop();
        globalThis.removeEventListener("online", listener);
        globalThis.removeEventListener("offline", listener);
      };
    },
  };
}

/** 로그인이 풀렸거나 챕터가 지워지면 구독이 오류를 준다. 저장이 같은 답을 받으므로 여기서는 넘긴다. */
function versionOf(read: () => number | undefined): number | undefined {
  try {
    return read();
  } catch {
    // 읽을 번호가 없다.
  }
}

/** 로그인은 돌아올 수 있으니 거절이 아니라 다시 할 실패다. */
async function rejecting<Result>(saving: Promise<Result>): Promise<Result> {
  try {
    return await saving;
  } catch (error) {
    const code = errorCode(error) as PublicErrorCode | null;
    if (code === null || code === "unauthenticated") {
      throw error;
    }
    throw new SaveRejected(
      code === "image-not-found"
        ? { kind: "rejected", code, ids: idsOf(error) }
        : { kind: "rejected", code },
      { cause: error },
    );
  }
}

function idsOf(error: unknown): readonly string[] {
  const { ids } = error instanceof ConvexError ? (error.data as { ids?: unknown }) : {};
  return Array.isArray(ids) ? ids.map(String) : [];
}
