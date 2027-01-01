/** 이 탭이 이 기기에 하는 일 하나씩. 화면을 옮겨도 남는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { endLeaving, startLeaving } from "../../auth/leaving.js";
import { wait } from "../../lib/insist.js";
import { forgetImports } from "../imports/server.js";
import { forgetBooks } from "../writing/session.js";
import { type DraftStore, idbDraftStore } from "./draftStore.js";
import { createRecorder, type Recorder } from "./recorder.js";
import { countDelayedSaves } from "./server.js";
import { browserTabs, type Tabs } from "./tabs.js";

export interface Device {
  store: DraftStore;
  tabs: Tabs;
  recorder: Recorder;
}

let device: Device | null = null;
/** 마지막으로 안 작가. 로그인이 풀려도 쓰던 글을 그 작가의 것으로 남긴다. */
let author: Id<"users"> | null = null;
const authorKnown = Promise.withResolvers<void>();
/** 화면을 연 바로 뒤에는 서버가 아직 누구인지 답하지 않았다. */
const KNOWN_WITHIN_MS = 3000;

export const knownAuthor = (): Id<"users"> | null => author;
export const rememberAuthor = (userId: Id<"users">): void => {
  author = userId;
  authorKnown.resolve();
};

/** 셸을 만들 때 읽히므로 처음 부를 때 만든다. */
export function openDevice(convex: ConvexReactClient): Device {
  device ??= createDevice(convex);
  return device;
}

function createDevice(convex: ConvexReactClient): Device {
  const store = idbDraftStore();
  const tabs = browserTabs();
  const recorder = createRecorder({
    ...{ store, tabs },
    onDelayed: (delayed) => countDelayedSaves(convex, delayed),
  });
  store.listen((news) => {
    if (news.kind === "forgotten" && news.userId === author) {
      // 먼저 남기기를 멈춰야 책을 닫는 동안 다시 쓰지 않는다.
      recorder.stop();
      forgetBooks();
      forgetImports();
      // 로그아웃한 탭이 지운 뒤에 이 탭이 쓰던 것이 들어갔을 수 있다.
      store.forget(news.userId).catch(() => undefined);
    }
  });
  return { store, tabs, recorder };
}

/** 작가가 이 탭에서 챕터를 지웠다. 저장하지 못한 글을 되살릴지 묻지 않는다. */
export const forgetChapterDraft = (chapterId: Id<"chapters">): void =>
  device?.recorder.release(chapterId);

/** 누구의 글인지 모르면 던진다. 함께 쓰는 컴퓨터에서 다른 작가의 글을 지우거나 이 작가의 글을 두고 가지 않는다. */
async function mine(): Promise<Device & { userId: Id<"users"> }> {
  if (author === null) {
    await Promise.race([authorKnown.promise, wait(KNOWN_WITHIN_MS)]);
  }
  if (device === null || author === null) {
    throw new Error("아직 작가를 모른다");
  }
  return { ...device, userId: author };
}

/** 서버에 가지 못한 이 작가의 글이 이 기기에 있는지. 로그아웃하기 전에 묻는다. */
export async function hasLocalDrafts(): Promise<boolean> {
  const { store, recorder, userId } = await mine();
  return (
    recorder.hasUnsaved() || ((await store.canOpen()) && (await store.list(userId)).length > 0)
  );
}

/** 이 작가의 글과 파일 이름을 이 기기와 열린 탭 모두에서 지운다. 로그아웃하기 전에 부른다. */
export async function forgetLocalDrafts(): Promise<void> {
  const { store, userId } = await mine();
  startLeaving(userId);
  // 이 탭도 듣고, 다른 탭과 똑같이 버린다.
  store.tell({ kind: "forgotten", userId });
  try {
    if (await store.canOpen()) {
      await store.forget(userId);
    }
  } catch (error) {
    endLeaving();
    throw error;
  }
}
