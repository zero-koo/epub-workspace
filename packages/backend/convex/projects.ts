import { ConvexError, compareValues, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { setImageRefs } from "./lib/assetRefs.js";
import { checkBook } from "./lib/bookFields.js";
import { assertBelowProjectLimit } from "./lib/projectLimit.js";
import { bumpProjectVersion, startProjectRevision } from "./lib/projectRevision.js";
import { getOwned, type OwnerMutationCtx, ownerMutation, ownerQuery } from "./owner.js";
import { projectMetadataValidator } from "./schema.js";

/** 한도(`PROJECT_LIMIT`)보다 넉넉하다. 한도를 낮춰도 이미 있는 책이 목록에서 사라지지 않는다. */
const LIST_SIZE = 200;

export const create = ownerMutation({
  args: { title: v.string(), language: v.string() },
  handler: async (ctx, { title, language }): Promise<Id<"projects">> => {
    checkBook({ title, language });
    await assertBelowProjectLimit(ctx);
    const projectId = await ctx.db.insert("projects", {
      ownerId: ctx.owner._id,
      title,
      language,
      metadata: { subjects: [], contributors: [] },
      lifecycle: { state: "active" },
    });
    await startProjectRevision(ctx, projectId);
    return projectId;
  },
});

/** 최근에 만든 것부터 준다. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<Doc<"projects">[]> =>
    await ctx.db
      .query("projects")
      .withIndex("by_owner_and_state", (q) =>
        q.eq("ownerId", ctx.owner._id).eq("lifecycle.state", "active"),
      )
      .order("desc")
      .take(LIST_SIZE),
});

export const get = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<Doc<"projects">> =>
    await getOwned(ctx, "projects", projectId),
});

/** 넘긴 필드만 고친다. `metadata` 는 통째로 바꾸고, `coverAssetId` 의 `null` 은 표지를 뺀다. */
export const save = ownerMutation({
  args: {
    projectId: v.id("projects"),
    title: v.optional(v.string()),
    language: v.optional(v.string()),
    metadata: v.optional(projectMetadataValidator),
    coverAssetId: v.optional(v.union(v.id("assets"), v.null())),
  },
  handler: async (ctx, { projectId, coverAssetId, ...fields }): Promise<null> => {
    const project = await getOwned(ctx, "projects", projectId);
    checkBook(fields);
    const cover = coverAssetId ? [await getCover(ctx, projectId, coverAssetId)] : [];
    const edits = {
      ...fields,
      ...(coverAssetId !== undefined && { coverAssetId: coverAssetId ?? undefined }),
    };

    const fieldNames = Object.keys(edits) as (keyof typeof edits)[];
    if (fieldNames.every((name) => compareValues(project[name], edits[name]) === 0)) {
      return null;
    }
    await ctx.db.patch("projects", projectId, edits);
    if (coverAssetId !== undefined) {
      await setImageRefs(ctx, { projectId, holderIds: [projectId] }, cover);
    }
    await bumpProjectVersion(ctx, projectId);
    return null;
  },
});

/** 자기 에셋이라도 다른 프로젝트의 것이나 표지로 올리지 않은 것은 거절한다. */
async function getCover(
  ctx: OwnerMutationCtx,
  projectId: Id<"projects">,
  assetId: Id<"assets">,
): Promise<Doc<"assets">> {
  const asset = await getOwned(ctx, "assets", assetId);
  if (asset.projectId !== projectId || asset.kind !== "cover") {
    throw new ConvexError({ code: "invalid-cover" });
  }
  return asset;
}
