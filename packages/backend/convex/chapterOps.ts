/** 챕터의 순서, 나누기와 합치기, 버전 기록(docs/ARCHITECTURE.md §4). */

import { headingsOf, joinChapters } from "@epub/chapter";
import { type PaginationResult, paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import {
  addChapter,
  currentVersionOf,
  deleteChapter,
  type Inserted,
  insertChapter,
  insertVersion,
  type SaveResult,
  saveBody,
  supersede,
} from "./chapters.js";
import { checkChapterTitle } from "./lib/bookFields.js";
import { migrateBody, readChapter } from "./lib/chapterBody.js";
import { isRightAfter, moveChapter } from "./lib/chapterOrder.js";
import { moveChapterTo, partIdOf, placeBehind } from "./lib/parts.js";
import { bumpProjectVersion } from "./lib/projectRevision.js";
import { getToc, mergeInToc, splitInToc } from "./lib/toc.js";
import {
  getOwned,
  type OwnerMutationCtx,
  type OwnerQueryCtx,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

/**
 * 챕터를 `after` 바로 뒤로, `null` 이면 책의 맨 앞으로 옮긴다. 부를 모르는 옛 편집기를 연 탭이 부른다. 지금 편집기는
 * `parts.moveChapter` 를 부른다.
 */
export const move = ownerMutation({
  args: { chapterId: v.id("chapters"), after: v.union(v.id("chapters"), v.null()) },
  handler: async (ctx, { chapterId, after }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    const previous = after && (await getOwned(ctx, "chapters", after));
    if (previous !== null && previous.projectId !== chapter.projectId) {
      throw new ConvexError({ code: "not-found" });
    }
    const isMoved =
      (await getToc(ctx, chapter.projectId)) === null
        ? (await moveChapter(ctx, chapter, previous)) !== null
        : after !== chapterId &&
          (await moveChapterTo(ctx, chapter, (outline) => placeBehind(outline, chapterId, after)));
    if (isMoved) {
      await bumpProjectVersion(ctx, chapter.projectId);
    }
    return null;
  },
});

export type SplitResult =
  | { stale: true; version: number }
  /** `version` 은 원래 챕터의 새 버전이고 `chapterId` 는 새 챕터다. */
  | { stale: false; version: number; chapterId: Id<"chapters"> };

/**
 * 챕터를 둘로 나눈다. 원래 챕터의 본문은 `head` 가 되고, `tail` 은 바로 다음에 생기는 `title` 챕터의 본문이 된다. 초안
 * 표시는 원래 챕터의 것이다. `stale` 이면 아무것도 쓰지 않았다. 나누기 전의 글은 지워지지 않는 기록으로 남는다.
 *
 * 편집기가 나눠 보낸다. 너무 길어 저장할 수 없는 챕터는 서버에 없는 글이라 서버가 나눌 수 없다.
 */
export const split = ownerMutation({
  args: {
    chapterId: v.id("chapters"),
    baseVersion: v.number(),
    head: v.string(),
    tail: v.string(),
    title: v.string(),
  },
  handler: async (ctx, { chapterId, baseVersion, head, tail, title }): Promise<SplitResult> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    checkChapterTitle(title);
    const { stale, version } = await saveBody(ctx, {
      ...{ chapterId, baseVersion, doc: head, source: "autosave" },
      ...{ keep: { memo: "나누기 전의 글" } },
    });
    if (stale) {
      return { stale, version };
    }
    const { projectId, isDraft } = chapter;
    const body = { doc: tail, source: "manual" } as const;
    const { added } = await insertChapter(ctx, { projectId, title, isDraft }, body, chapter);
    await splitInToc(ctx, chapter, added, {
      head: headingsOf(readChapter(head)),
      tail: headingsOf(readChapter(tail)),
    });
    return { stale, version, chapterId: added._id };
  },
});

/**
 * 챕터를 바로 앞 챕터 `into` 에 합친다. 서버에 저장된 글을 잇고, 합친 챕터는 책에서 빠진다. 둘 가운데 하나라도 초안이면
 * 초안이 된다. `at` 은 이어진 글이 시작하는 블록의 번호다.
 *
 * 합치기 전의 두 글과 합친 챕터의 지워지지 않는 기록은 `into` 의 기록이 된다. 합친 챕터의 나머지 자동 저장은 지운다.
 */
export const merge = ownerMutation({
  args: { chapterId: v.id("chapters"), into: v.id("chapters") },
  handler: async (ctx, { chapterId, into }): Promise<{ version: number; at: number }> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    const target = await getOwned(ctx, "chapters", into);
    if (!(await isRightAfter(ctx, chapter, target))) {
      throw new ConvexError({ code: "chapter-moved" });
    }
    const current = await currentVersionOf(ctx, into);
    const merged = await currentVersionOf(ctx, chapterId);
    const [first, second] = [await readCurrent(ctx, current), await readCurrent(ctx, merged)];
    const { doc, at } = joinChapters(first, second);

    const savedAt = Date.now();
    const name = `『${chapter.title || "제목 없음"}』`;
    await supersede(ctx, current, { savedAt, keep: { memo: "합치기 전의 글" } });
    await supersede(ctx, merged, { savedAt, keep: { memo: `${name} 합치기 전의 글` } });
    const version = await adoptVersions(ctx, chapterId, {
      ...{ into, from: current.version, memo: `${name}의 기록` },
    });
    const { projectId } = target;
    await insertVersion(ctx, {
      ...{ projectId, chapterId: into, version, savedAt },
      ...{ doc: JSON.stringify(doc), source: "autosave" },
    });
    if (chapter.isDraft && !target.isDraft) {
      await ctx.db.patch("chapters", into, { isDraft: true });
    }
    await mergeInToc(ctx, chapter, target, headingsOf(second));
    await deleteChapter(ctx, chapter);
    await bumpProjectVersion(ctx, projectId);
    return { version, at };
  },
});

async function readCurrent(
  ctx: OwnerQueryCtx,
  { bodyId, docSchemaVersion }: Doc<"chapterVersions">,
) {
  const { doc } = await getOwned(ctx, "chapterBodies", bodyId);
  return readChapter(migrateBody({ doc, docSchemaVersion }));
}

/** 정리 작업이 지우지 않는 기록인지(`cleanup/autosaves.ts`). */
const IS_KEPT: Record<Doc<"chapterVersions">["source"], boolean> = {
  autosave: false,
  manual: true,
  import: true,
  "pre-import-overwrite": true,
};
const KEPT_SOURCES = (Object.keys(IS_KEPT) as (keyof typeof IS_KEPT)[]).filter(
  (source) => IS_KEPT[source],
);

/**
 * 챕터의 지워지지 않는 기록을 `into` 로 옮겨 `from` 다음 번호부터 매기고, 그다음 번호를 준다. 이미지 참조는 버전의 것이라
 * 그대로다. 너무 많으면 트랜잭션 한도에 걸려 아무것도 바뀌지 않는다.
 */
async function adoptVersions(
  { db }: Pick<OwnerMutationCtx, "db">,
  chapterId: Id<"chapters">,
  { into, from, memo }: { into: Id<"chapters">; from: number; memo: string },
): Promise<number> {
  const bySource = await Promise.all(
    KEPT_SOURCES.map(
      async (source) =>
        await db
          .query("chapterVersions")
          .withIndex("by_chapter_and_source_and_superseded_at", (q) =>
            q.eq("chapterId", chapterId).eq("source", source),
          )
          // biome-ignore lint/nursery/noConvexCollectInQuery: 일부만 옮기면 나머지 기록을 잃는다
          .collect(),
    ),
  );
  const kept = bySource.flat().toSorted((one, other) => one.version - other.version);
  await Promise.all(
    kept.map((version, index) =>
      db.patch("chapterVersions", version._id, {
        ...{ chapterId: into, version: from + index + 1, memo: version.memo ?? memo },
      }),
    ),
  );
  return from + kept.length + 1;
}

/** 최신 버전부터 한 쪽씩 준다. 본문은 읽지 않는다. `supersededAt` 이 없는 것이 현재 본문이다. */
export const listVersions = ownerQuery({
  args: { chapterId: v.id("chapters"), paginationOpts: paginationOptsValidator },
  handler: async (
    ctx,
    { chapterId, paginationOpts },
  ): Promise<PaginationResult<Doc<"chapterVersions">>> => {
    await getOwned(ctx, "chapters", chapterId);
    return await ctx.db
      .query("chapterVersions")
      .withIndex("by_chapter_and_version", (q) => q.eq("chapterId", chapterId))
      .order("desc")
      .paginate(paginationOpts);
  },
});

/** 미리보기에 쓰는 옛 본문. */
export const getVersionBody = ownerQuery({
  args: { versionId: v.id("chapterVersions") },
  handler: async (ctx, { versionId }): Promise<{ doc: string; docSchemaVersion: number }> => {
    const { doc, docSchemaVersion } = await readVersion(ctx, versionId);
    return { doc, docSchemaVersion };
  },
});

/**
 * 현재로 복원. `stale` 이면 아무것도 쓰지 않았다. 밀려나는 본문은 지워지지 않는 기록으로 남는다.
 */
export const restore = ownerMutation({
  args: { versionId: v.id("chapterVersions"), baseVersion: v.number() },
  handler: async (ctx, { versionId, baseVersion }): Promise<SaveResult & Inserted> => {
    const { chapter, ...body } = await readVersion(ctx, versionId);
    return await saveBody(ctx, {
      ...{ chapterId: chapter._id, baseVersion, source: "manual" },
      ...{ doc: migrateBody(body), dropsMissingImages: true, keep: {} },
    });
  },
});

/** 새 챕터로 복원. 제목과 초안 표시는 원래 챕터의 것이고, 원래 챕터가 있는 부의 끝에 생긴다. */
export const restoreAsNew = ownerMutation({
  args: { versionId: v.id("chapterVersions") },
  handler: async (ctx, { versionId }): Promise<Inserted & { chapterId: Id<"chapters"> }> => {
    const { chapter, ...body } = await readVersion(ctx, versionId);
    const { projectId, title, isDraft } = chapter;
    return await addChapter(
      ctx,
      { projectId, title, isDraft },
      { doc: migrateBody(body), source: "manual", dropsMissingImages: true },
      await partIdOf(ctx, chapter),
    );
  },
});

/** 지운 챕터의 버전은 정리될 때까지 남지만 없는 것과 같다. */
async function readVersion(ctx: OwnerQueryCtx, versionId: Id<"chapterVersions">) {
  const { chapterId, bodyId, docSchemaVersion } = await getOwned(ctx, "chapterVersions", versionId);
  const chapter = await getOwned(ctx, "chapters", chapterId);
  const { doc } = await getOwned(ctx, "chapterBodies", bodyId);
  return { chapter, doc, docSchemaVersion };
}
