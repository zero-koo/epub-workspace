/** 되살리기와 저장 충돌이 서버에 하는 일. 테스트는 이 자리에 가짜 서버를 넣는다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { SaveResult } from "@epub/backend/convex/chapters.js";
import type { ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import { errorCode } from "../../lib/messages.js";
import type { StoredBody } from "../writing/body.js";
import type { DelayedSaves } from "./recorder.js";

type ChapterId = Id<"chapters">;
type ProjectId = Id<"projects">;

export interface ManualSave {
  chapterId: ChapterId;
  doc: string;
  baseVersion: number;
  memo: string;
}

export interface NewChapter {
  projectId: ProjectId;
  title: string;
  isDraft: boolean;
  doc: string;
}

export interface RecoveryServer {
  /** 챕터가 없으면 `null` 이다. */
  getBody: (chapterId: ChapterId) => Promise<StoredBody | null>;
  /** 책이 없거나 휴지통에 있으면 `null` 이다. */
  getTitles: (projectId: ProjectId) => Promise<ReadonlyMap<ChapterId, string> | null>;
  /** 직접 저장. 밀려나는 자동 저장도 지워지지 않게 한다. */
  saveManual: (edit: ManualSave) => Promise<SaveResult>;
  rename: (chapterId: ChapterId, title: string) => Promise<void>;
  createChapter: (chapter: NewChapter) => Promise<ChapterId>;
  createBook: (book: { title: string; language: string }) => Promise<ProjectId>;
  isOnline: () => boolean;
}

export function recoveryServer(convex: ConvexReactClient): RecoveryServer {
  return {
    getBody: async (chapterId) =>
      await unlessMissing(convex.query(api.chapters.getBody, { chapterId })),
    getTitles: async (projectId) => {
      const chapters = await unlessMissing(convex.query(api.chapters.list, { projectId }));
      return chapters && new Map(chapters.map(({ _id, title }) => [_id, title]));
    },
    saveManual: async (edit) =>
      await convex.mutation(api.chapters.saveManual, { ...edit, keepsReplaced: true }),
    rename: async (chapterId, title) => {
      await convex.mutation(api.chapters.rename, { chapterId, title });
    },
    createChapter: async (chapter) => await convex.mutation(api.chapters.create, chapter),
    createBook: async (book) => await convex.mutation(api.projects.create, book),
    // WebSocket 은 끊긴 것을 늦게 안다. 브라우저가 먼저 아는 때가 있다.
    isOnline: () => navigator.onLine && convex.connectionState().isWebSocketConnected,
  };
}

async function unlessMissing<Result>(reading: Promise<Result>): Promise<Result | null> {
  try {
    return await reading;
  } catch (error) {
    if (errorCode(error) === "not-found") {
      return null;
    }
    throw error;
  }
}

/** 카운터는 부르지 못해도 다시 하지 않고 알리지 않는다(docs/SCREENS.md §15). */
export const countDelayedSaves = (convex: ConvexReactClient, delayed: DelayedSaves): void =>
  void convex
    .mutation(api.editorEvents.record, { event: "editor.saves_delayed", ...delayed })
    .catch(() => undefined);

export const countOffer = (convex: ConvexReactClient, serverAhead: boolean): void =>
  void convex
    .mutation(api.editorEvents.record, { event: "editor.restore_offered", serverAhead })
    .catch(() => undefined);

/** 서버가 없다고 한 이미지. 그 오류가 아니면 비어 있다. */
export const missingImagesOf = (error: unknown): readonly string[] =>
  errorCode(error) === "image-not-found" && error instanceof ConvexError
    ? (error.data as { ids: string[] }).ids
    : [];
