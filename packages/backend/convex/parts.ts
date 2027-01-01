/** 챕터를 부로 묶는다(docs/ARCHITECTURE.md §5.1). 챕터의 순서와 묶음을 바꾸는 편집기의 함수가 여기 있다. */

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel.js";
import { checkChapterTitle } from "./lib/bookFields.js";
import { moveChapter as moveBehind } from "./lib/chapterOrder.js";
import type { Anchor, Outline } from "./lib/outline.js";
import { createPart, moveChapterTo, movePartTo, removePart, renamePartTo } from "./lib/parts.js";
import { bumpProjectVersion } from "./lib/projectRevision.js";
import { getToc, listParts } from "./lib/toc.js";
import {
  getOwned,
  type OwnerMutationCtx,
  type OwnerQueryCtx,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

/** 목록에서 바로 앞에 오는 것. 맨 앞이면 `null` 이다. */
const afterValidator = v.union(
  v.object({ chapterId: v.id("chapters") }),
  v.object({ partId: v.string() }),
  v.null(),
);

/** 목차의 부와 챕터를 목차의 순서로 준다. 부가 없으면 비어 있다. 챕터의 순서에 `arrange` 로 입혀 쓴다. */
export const list = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<Outline> => {
    await getOwned(ctx, "projects", projectId);
    return await listParts(ctx, projectId);
  },
});

/**
 * 부를 만들고 그 id 를 준다. `from` 을 주면 그 챕터부터 부의 끝까지, 부 밖이면 다음 부 앞까지를 담는다. 주지 않으면 책의 맨 끝에
 * 빈 부를 둔다. 목차에 더 담을 수 없으면 `toc-full` 이다.
 */
export const create = ownerMutation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
    from: v.optional(v.id("chapters")),
  },
  handler: async (ctx, { projectId, title, from }): Promise<string> => {
    await getOwned(ctx, "projects", projectId);
    checkChapterTitle(title);
    const first = from === undefined ? null : await ownedIn(ctx, projectId, from);
    const partId = await createPart(ctx, projectId, title, first);
    await bumpProjectVersion(ctx, projectId);
    return partId;
  },
});

const partArgs = { projectId: v.id("projects"), partId: v.string() };

export const rename = ownerMutation({
  args: { ...partArgs, title: v.string() },
  handler: async (ctx, { projectId, partId, title }): Promise<null> => {
    await getOwned(ctx, "projects", projectId);
    checkChapterTitle(title);
    await bumpIf(ctx, projectId, await renamePartTo(ctx, projectId, partId, title));
    return null;
  },
});

/** 부를 챕터째 `after` 바로 뒤로, `null` 이면 책의 맨 앞으로 옮긴다. */
export const move = ownerMutation({
  args: { ...partArgs, after: afterValidator },
  handler: async (ctx, { projectId, partId, after }): Promise<null> => {
    await getOwned(ctx, "projects", projectId);
    await checkAnchor(ctx, projectId, after);
    await bumpIf(ctx, projectId, await movePartTo(ctx, projectId, partId, after));
    return null;
  },
});

/** 부를 없앤다. 챕터는 그 자리에 남는다. */
export const remove = ownerMutation({
  args: partArgs,
  handler: async (ctx, { projectId, partId }): Promise<null> => {
    await getOwned(ctx, "projects", projectId);
    await bumpIf(ctx, projectId, await removePart(ctx, projectId, partId));
    return null;
  },
});

/** 챕터를 부 안이나 부 밖(`partId` 가 `null`)의 `after` 바로 뒤로, `null` 이면 그 맨 앞으로 옮긴다. */
export const moveChapter = ownerMutation({
  args: {
    chapterId: v.id("chapters"),
    partId: v.union(v.string(), v.null()),
    after: afterValidator,
  },
  handler: async (ctx, { chapterId, partId, after }): Promise<null> => {
    const chapter = await getOwned(ctx, "chapters", chapterId);
    const { projectId } = chapter;
    const previous = await checkAnchor(ctx, projectId, after);
    // 목차가 없는 책은 부도 없어 이웃한 챕터만 읽는다.
    const isFlat =
      partId === null &&
      (after === null || previous !== null) &&
      (await getToc(ctx, projectId)) === null;
    await bumpIf(
      ctx,
      projectId,
      isFlat
        ? (await moveBehind(ctx, chapter, previous)) !== null
        : await moveChapterTo(ctx, chapter, () => ({ partId, after })),
    );
    return null;
  },
});

const bumpIf = async (ctx: OwnerMutationCtx, projectId: Id<"projects">, isChanged: boolean) => {
  if (isChanged) {
    await bumpProjectVersion(ctx, projectId);
  }
};

/** 챕터면 같은 책의 것인지 보고 그 챕터를 준다. */
const checkAnchor = async (ctx: OwnerQueryCtx, projectId: Id<"projects">, after: Anchor | null) =>
  after !== null && "chapterId" in after ? await ownedIn(ctx, projectId, after.chapterId) : null;

async function ownedIn(ctx: OwnerQueryCtx, projectId: Id<"projects">, chapterId: Id<"chapters">) {
  const chapter = await getOwned(ctx, "chapters", chapterId);
  if (chapter.projectId !== projectId) {
    throw new ConvexError({ code: "not-found" });
  }
  return chapter;
}
