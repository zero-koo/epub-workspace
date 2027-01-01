/** 챕터를 앞 챕터에 합친다(docs/SCREENS.md §10). */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { ConvexReactClient } from "convex/react";
import type { BookSession, ChapterSession } from "../../contracts.js";
import { isOnline } from "../../lib/connection.js";
import { type ErrorCode, errorCode, errorMessage } from "../../lib/messages.js";
import { readBody } from "../writing/body.js";
import { type Chapter, titleOf } from "./chapter.js";

const OFFLINE = "서버와 이어지지 않아 합치지 않았습니다. 이어진 뒤에 다시 시도해 주세요.";
const MERGED_TOO_LONG =
  "합치면 챕터가 너무 깁니다. 한 챕터는 25만 자까지입니다. 아무것도 바꾸지 않았습니다.";
/** 이 코드들의 보통 문구는 지금 원고를 고치라는 말이라 여기에 맞지 않는다. */
const MERGE_LIMITS: Partial<Record<ErrorCode, string>> = {
  "text-too-long": MERGED_TOO_LONG,
  "body-too-large": MERGED_TOO_LONG,
  "too-many-images":
    "합치면 이미지가 너무 많습니다. 한 챕터는 500장까지입니다. 아무것도 바꾸지 않았습니다.",
};

export type MergeOutcome =
  /** `at` 은 이어진 글이 시작하는 블록의 번호다. */
  | { kind: "merged"; at: number }
  /** 아무것도 바뀌지 않았다. */
  | { kind: "failed"; message: string };

const failed = (message: string): MergeOutcome => ({ kind: "failed", message });
const unsaved = (chapter: Chapter) =>
  failed(
    `『${titleOf(chapter)}』에 저장하지 못한 글이 있어 합치지 않았습니다. 그 챕터를 열어 원고 위의 안내대로 한 뒤 다시 시도해 주세요.`,
  );

/** 쓰던 글을 저장하고 서버에 저장된 두 글을 합친다. 앞 챕터를 열어 두었으면 그 원고도 합친 글이 된다. */
export async function mergeIntoPrevious(
  convex: ConvexReactClient,
  { current, flushAll }: BookSession,
  chapter: Chapter,
  previous: Chapter,
): Promise<MergeOutcome> {
  const open = [previous, chapter].find(({ _id }) => _id === current?.chapterId);
  const session = open === undefined ? null : current;
  // 복구 제안이 멈춰 둔 원고다. 이 기기에만 있는 글을 어떻게 할지 먼저 고른다.
  if (open !== undefined && session?.editor.isEditable === false) {
    return unsaved(open);
  }
  session?.pause();
  const outcome = await send(convex, flushAll, [previous, chapter]);
  if (outcome.kind === "merged" && open === previous && session !== null) {
    await showMerged(convex, session);
  }
  // 없어진 챕터는 뒤늦게 저장하지 않게 멈춘 채로 둔다.
  if (outcome.kind === "failed" || open === previous) {
    session?.resume();
  }
  return outcome;
}

async function send(
  convex: ConvexReactClient,
  flushAll: BookSession["flushAll"],
  [previous, chapter]: readonly [Chapter, Chapter],
): Promise<MergeOutcome> {
  try {
    const { unsaved: left } = await flushAll();
    // 끊긴 채 보내면 Convex 가 쌓아 두었다가, 작가가 잊은 뒤에 합친다.
    if (!isOnline(convex)) {
      return failed(OFFLINE);
    }
    const held = [previous, chapter].find(({ _id }) =>
      left.some(({ chapterId }) => chapterId === _id),
    );
    if (held !== undefined) {
      return unsaved(held);
    }
    const ids = { chapterId: chapter._id, into: previous._id };
    const { at } = await convex.mutation(api.chapterOps.merge, ids);
    return { kind: "merged", at };
  } catch (error) {
    const code = errorCode(error);
    return failed((code !== null && MERGE_LIMITS[code]) || errorMessage(error));
  }
}

async function showMerged(
  convex: ConvexReactClient,
  { chapterId, replaceBody }: ChapterSession,
): Promise<void> {
  try {
    const body = await convex.query(api.chapters.getBody, { chapterId });
    replaceBody(readBody(body), body.version);
  } catch {
    // 서버에는 이미 끝난 일이다. 원고는 다시 이어질 때 새 버전을 따라간다.
  }
}
