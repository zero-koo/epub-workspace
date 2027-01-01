/** 작가의 상용구. 책이 아니라 작가의 것이라 모든 책에서 쓴다(docs/ARCHITECTURE.md §5.8). */

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { checkClipName } from "./lib/bookFields.js";
import { checkBody } from "./lib/chapterBody.js";
import { getOwned, ownerMutation, ownerQuery } from "./owner.js";

/** docs/REQUIREMENTS.md §7.1. 목록을 통째로 구독하므로 두 상한을 곱한 것(3.2 MiB)이 읽기 한도(16 MiB) 안이어야 한다. */
const CLIP_LIMIT = 100;
const MAX_CLIP_BYTES = 32 * 1024;
/** 상한보다 넉넉하다. 상한을 낮춰도 이미 있는 상용구가 목록에서 사라지지 않는다. */
const LIST_SIZE = 200;

/** 최근에 만든 것부터 준다. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<Doc<"clips">[]> =>
    await ctx.db
      .query("clips")
      .withIndex("by_owner", (q) => q.eq("ownerId", ctx.owner._id))
      .order("desc")
      .take(LIST_SIZE),
});

export const create = ownerMutation({
  args: { name: v.string(), doc: v.string() },
  handler: async (ctx, { name, doc }): Promise<Id<"clips">> => {
    checkClipName(name);
    const body = checkClip(doc);
    const ownerId = ctx.owner._id;
    const clips = await ctx.db
      .query("clips")
      .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
      .take(CLIP_LIMIT);
    if (clips.length >= CLIP_LIMIT) {
      throw new ConvexError({ code: "clip-limit-reached" });
    }
    return await ctx.db.insert("clips", { ownerId, name, ...body });
  },
});

/** 넘긴 것만 고친다. */
export const save = ownerMutation({
  args: { clipId: v.id("clips"), name: v.optional(v.string()), doc: v.optional(v.string()) },
  handler: async (ctx, { clipId, name, doc }): Promise<null> => {
    await getOwned(ctx, "clips", clipId);
    if (name !== undefined) {
      checkClipName(name);
    }
    await ctx.db.patch("clips", clipId, {
      ...(name !== undefined && { name }),
      ...(doc !== undefined && checkClip(doc)),
    });
    return null;
  },
});

export const remove = ownerMutation({
  args: { clipId: v.id("clips") },
  handler: async (ctx, { clipId }): Promise<null> => {
    await getOwned(ctx, "clips", clipId);
    await ctx.db.delete("clips", clipId);
    return null;
  },
});

/** 챕터의 본문과 같은 검사를 지난 글. 이미지는 한 책의 에셋이라 다른 책에서 볼 수 없어 받지 않는다. */
function checkClip(received: string): Pick<Doc<"clips">, "doc" | "docSchemaVersion"> {
  const { doc, docSchemaVersion, imageSources } = checkBody(received);
  if (imageSources.size > 0) {
    throw new ConvexError({ code: "clip-has-image" });
  }
  if (new TextEncoder().encode(doc).length > MAX_CLIP_BYTES) {
    throw new ConvexError({ code: "clip-too-long" });
  }
  return { doc, docSchemaVersion };
}
