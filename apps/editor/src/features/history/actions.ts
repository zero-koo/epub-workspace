/** 서버의 버전을 직접 올리는 두 가지 일. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { readBody } from "../writing/body.js";
import type { Hold, Unsaved } from "./hold.js";

/** 저장하지 못한 글이 있어 시작하지 않은 까닭. */
export const UNSAVED_MESSAGES: Record<Unsaved, string> = {
  offline: "지금 글을 저장하지 못해 멈췄습니다. 서버와 이어진 뒤에 다시 시도해 주세요.",
  stale:
    "지금 글이 저장되지 않았습니다. 창을 닫고 원고 위의 안내에서 어느 글을 둘지 먼저 골라 주세요.",
  rejected: "지금 글을 저장할 수 없어 멈췄습니다. 창을 닫고 원고 위의 안내대로 고쳐 주세요.",
};

export interface Target {
  convex: ConvexReactClient;
  hold: Hold;
  chapterId: Id<"chapters">;
  /** 작가가 보고 있는 글의 버전. 서버가 이보다 앞섰으면 쓰지 않는다. */
  seen: number;
}

type Blocked = { kind: "unsaved"; reason: Unsaved } | { kind: "stale"; version: number };

/** 현재로 복원. 되돌리기 전 글은 서버가 지우지 않는 기록으로 남긴다. */
export async function restoreVersion(
  target: Target,
  versionId: Id<"chapterVersions">,
): Promise<Blocked | { kind: "restored"; omittedImages: number }> {
  const { convex, hold, chapterId } = target;
  const base = await settledBase(target);
  if (typeof base === "object") {
    return base;
  }
  const { stale, version, omittedImages } = await convex.mutation(api.chapterOps.restore, {
    versionId,
    baseVersion: base,
  });
  if (stale) {
    return { kind: "stale", version };
  }
  try {
    hold.show(await convex.query(api.chapters.getBody, { chapterId }));
  } catch {
    // 이미 되돌렸다. 원고는 놓을 때 서버의 새 버전을 따라간다.
  }
  return { kind: "restored", omittedImages };
}

/** 지금 글을 지우지 않는 기록으로 남긴다. */
export async function keepVersion(
  target: Target,
  memo: string,
): Promise<Blocked | { kind: "kept" }> {
  const { convex, hold, chapterId } = target;
  const base = await settledBase(target);
  if (typeof base === "object") {
    return base;
  }
  const body = await convex.query(api.chapters.getBody, { chapterId });
  if (body.version !== base) {
    return { kind: "stale", version: body.version };
  }
  const { stale, version } = await convex.mutation(api.chapters.saveManual, {
    chapterId,
    doc: JSON.stringify(readBody(body)),
    baseVersion: base,
    ...(memo !== "" && { memo }),
  });
  if (stale) {
    return { kind: "stale", version };
  }
  hold.show({ ...body, version });
  return { kind: "kept" };
}

/** 저장하지 못한 글을 먼저 저장하고 기준으로 삼을 버전을 준다. 방금 보낸 저장은 버전을 올리므로 다시 묻는다. */
async function settledBase({ convex, hold, chapterId, seen }: Target): Promise<number | Blocked> {
  const result = await hold.settle();
  switch (result) {
    case "clean":
      return seen;
    case "saved":
      return await convex.query(api.chapters.currentVersion, { chapterId });
    default:
      return { kind: "unsaved", reason: result };
  }
}
