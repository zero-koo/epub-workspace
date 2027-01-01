/** 버전 기록에서 서버에 쓰는 일. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { readBody } from "../writing/body.js";
import type { Hold, UnsavedReason } from "./hold.js";

/** 시작하지 않은 까닭. */
export const BLOCKED_MESSAGES: Record<UnsavedReason, string> = {
  offline:
    "서버와 이어지지 않아 멈췄습니다. 지금 글은 그대로 있습니다. 이어진 뒤에 다시 시도해 주세요.",
  stale:
    "지금 글이 아직 저장되지 않아 멈췄습니다. 이 챕터의 원고 위에서 어느 글을 둘지 먼저 골라 주세요.",
  rejected:
    "지금 글을 저장할 수 없어 멈췄습니다. 글은 그대로 있습니다. 이 챕터의 원고 위 안내대로 고쳐 주세요.",
};

export interface Target {
  convex: ConvexReactClient;
  hold: Hold;
  chapterId: Id<"chapters">;
  /** 작가가 보고 있는 글의 버전. 열려 있지 않은 챕터는 이것이 기준이다. */
  seen: number;
}

interface Blocked {
  kind: "blocked";
  reason: UnsavedReason;
}
/** 다른 곳에서 먼저 저장해 아무것도 쓰지 않았다. 원고는 그 글로 바뀌었다. */
interface Stale {
  kind: "stale";
}

/** 현재로 복원. 되돌리기 전 글은 서버가 지우지 않는 기록으로 남긴다. */
export async function restoreVersion(
  target: Target,
  versionId: Id<"chapterVersions">,
): Promise<Blocked | Stale | { kind: "restored"; omittedImages: number }> {
  const base = await settledBase(target);
  if (typeof base === "object") {
    return base;
  }
  const { stale, omittedImages } = await target.convex.mutation(api.chapterOps.restore, {
    versionId,
    baseVersion: base,
  });
  await followServer(target);
  return stale ? { kind: "stale" } : { kind: "restored", omittedImages };
}

/** 지금 글을 지우지 않는 기록으로 남긴다. */
export async function keepVersion(
  target: Target,
  memo: string,
): Promise<Blocked | Stale | { kind: "kept" }> {
  const { convex, hold, chapterId } = target;
  const base = await settledBase(target);
  if (typeof base === "object") {
    return base;
  }
  const body = await convex.query(api.chapters.getBody, { chapterId });
  if (body.version !== base) {
    hold.show(body);
    return { kind: "stale" };
  }
  const { stale, version } = await convex.mutation(api.chapters.saveManual, {
    chapterId,
    doc: JSON.stringify(readBody(body)),
    baseVersion: base,
    ...(memo !== "" && { memo }),
  });
  if (stale) {
    await followServer(target);
    return { kind: "stale" };
  }
  hold.show({ ...body, version });
  return { kind: "kept" };
}

/** 새 챕터로 복원. 지금 글을 건드리지 않으므로 저장하지 못한 글이 있어도 된다. */
export async function copyVersion(
  convex: ConvexReactClient,
  versionId: Id<"chapterVersions">,
): Promise<Blocked | { kind: "copied"; omittedImages: number; chapterId: Id<"chapters"> }> {
  return isOffline(convex)
    ? { kind: "blocked", reason: "offline" }
    : { kind: "copied", ...(await convex.mutation(api.chapterOps.restoreAsNew, { versionId })) };
}

/** 저장하지 못한 글을 먼저 저장하고 기준으로 삼을 버전을 준다. */
async function settledBase({ convex, hold, seen }: Target): Promise<number | Blocked> {
  const result = await hold.settle();
  if (result !== "saved") {
    return { kind: "blocked", reason: result };
  }
  return isOffline(convex) ? { kind: "blocked", reason: "offline" } : (hold.version() ?? seen);
}

/** 끊긴 채 보내면 Convex 가 쌓아 두었다가, 작가가 잊은 뒤에 되돌린다. */
export const isOffline = (convex: ConvexReactClient): boolean =>
  !(navigator.onLine && convex.connectionState().isWebSocketConnected);

async function followServer({ convex, hold, chapterId }: Target): Promise<void> {
  try {
    hold.show(await convex.query(api.chapters.getBody, { chapterId }));
  } catch {
    // 서버에는 이미 끝난 일이다. 원고는 놓을 때 새 버전을 따라간다.
  }
}
