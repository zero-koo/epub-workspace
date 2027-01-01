/** 책 전체의 본문을 다루는 일. 찾아 바꾸기와 통계가 쓴다(docs/ARCHITECTURE.md §9.7). */

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { type SaveResult, saveBody } from "./chapters.js";
import { getOwned, type OwnerQueryCtx, ownerMutation, ownerQuery } from "./owner.js";

/** 한 번에 읽는 챕터의 수. 조회 4 096번 안에 든다. */
const MAX_BODIES = 200;
/** 함께 읽는 본문의 수. */
const GROUP = 8;
/**
 * 본문의 글자 수가 이만큼 쌓이면 나머지는 다음에 준다. 한 글자가 3바이트까지라 6 MB 이고, 마지막 묶음이 모두 상한(1 MB)
 * 이어도 한 번에 읽고 돌려주는 한도(16 MiB) 안에 든다.
 */
const ENOUGH_CHARACTERS = 2_000_000;
/** 만든 시각이 빠른 버전이 더 늦게 보일 수 있는 시간. mutation 은 시작한 시각을 적고 끝날 때 보인다. */
const SETTLING_MS = 10_000;

export interface BookBody {
  chapterId: Id<"chapters">;
  version: number;
  doc: string;
  docSchemaVersion: number;
}

export interface BookBodies {
  bodies: BookBody[];
  /** 다음에 `after` 로 줄 값. */
  next: number;
  isDone: boolean;
}

/**
 * `after` 뒤에 저장된 현재 본문. 0 이면 책의 처음부터다. 끝까지 읽은 뒤 `next` 를 다시 주면 그 사이 바뀐 챕터만 온다.
 *
 * 순서는 책의 순서가 아니라 저장된 순서이고, 막 저장된 본문은 다시 올 수 있다.
 */
export const read = ownerQuery({
  args: { projectId: v.id("projects"), after: v.number() },
  handler: async (ctx, { projectId, after }): Promise<BookBodies> => {
    await getOwned(ctx, "projects", projectId);
    const versions = await ctx.db
      .query("chapterVersions")
      .withIndex("by_project_and_superseded_at", (q) =>
        q.eq("projectId", projectId).eq("supersededAt", undefined).gt("_creationTime", after),
      )
      .take(MAX_BODIES);

    const bodies: BookBody[] = [];
    let characters = 0;
    let seen = 0;
    while (seen < versions.length && characters < ENOUGH_CHARACTERS) {
      const group = versions.slice(seen, seen + GROUP);
      // biome-ignore lint/performance/noAwaitInLoops: 앞 묶음의 크기를 보고 더 읽을지 정한다
      const found = await Promise.all(group.map((version) => bodyOf(ctx, version)));
      bodies.push(...found.flatMap((body) => body ?? []));
      characters = bodies.reduce((sum, { doc }) => sum + doc.length, 0);
      seen += group.length;
    }
    const last = versions[seen - 1]?._creationTime ?? after;
    const isDone = seen === versions.length && seen < MAX_BODIES;
    return {
      bodies,
      isDone,
      next: isDone ? Math.max(after, Math.min(last, Date.now() - SETTLING_MS)) : last,
    };
  },
});

/** 지운 챕터의 현재 버전은 정리될 때까지 남지만 없는 것과 같다. */
async function bodyOf(
  { db }: Pick<OwnerQueryCtx, "db">,
  { chapterId, version, bodyId, docSchemaVersion }: Doc<"chapterVersions">,
): Promise<BookBody | null> {
  const [chapter, body] = await Promise.all([
    db.get("chapters", chapterId),
    db.get("chapterBodies", bodyId),
  ]);
  return chapter && body && { chapterId, version, doc: body.doc, docSchemaVersion };
}

/** 찾아 바꾼 글을 저장한다. 바꾸기 전의 글은 정리 작업이 지우지 않는 기록으로 남는다. */
export const replace = ownerMutation({
  args: { chapterId: v.id("chapters"), doc: v.string(), baseVersion: v.number() },
  handler: async (ctx, edit): Promise<SaveResult> => {
    const { stale, version } = await saveBody(ctx, {
      ...{ ...edit, source: "autosave" },
      keep: { source: "pre-replace" },
    });
    return { stale, version };
  },
});
