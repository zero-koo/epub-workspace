/** 소유자 래퍼를 확인하려고 테스트에서만 두는 함수. 배포에는 들어가지 않는다. */

import { type ApiFromModules, anyApi } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../convex/_generated/dataModel.js";
import {
  getOwned,
  getOwnedTrashedProject,
  internalOwnerMutation,
  internalOwnerQuery,
  ownerAction,
  ownerMutation,
  ownerQuery,
} from "../convex/owner.js";

export const read = ownerQuery({ args: {}, handler: ({ owner }) => owner });
export const write = ownerMutation({ args: {}, handler: ({ owner }) => owner });

export const readStep = internalOwnerQuery({ args: {}, handler: ({ owner }) => owner });
export const writeStep = internalOwnerMutation({ args: {}, handler: ({ owner }) => owner });
const steps = (
  anyApi as unknown as ApiFromModules<{
    ownerProbe: { readStep: typeof readStep; writeStep: typeof writeStep };
  }>
).ownerProbe;

interface Seen {
  hasDb: boolean;
  owners: Doc<"users">[];
}

export const act = ownerAction({
  args: {},
  handler: async (ctx): Promise<Seen> => ({
    hasDb: "db" in ctx,
    owners: [
      ctx.owner,
      await ctx.runQuery(steps.readStep, {}),
      await ctx.runMutation(steps.writeStep, {}),
    ],
  }),
});

export const get = ownerQuery({
  args: {
    target: v.union(
      v.object({ table: v.literal("projects"), id: v.id("projects") }),
      v.object({ table: v.literal("chapters"), id: v.id("chapters") }),
      v.object({ table: v.literal("chapterVersions"), id: v.id("chapterVersions") }),
      v.object({ table: v.literal("chapterBodies"), id: v.id("chapterBodies") }),
      v.object({ table: v.literal("assets"), id: v.id("assets") }),
      v.object({ table: v.literal("exports"), id: v.id("exports") }),
      v.object({ table: v.literal("files"), id: v.id("files") }),
      v.object({ table: v.literal("imports"), id: v.id("imports") }),
    ),
  },
  handler: async (ctx, { target }) => (await getOwned(ctx, target.table, target.id))._id,
});

export const getTrashed = ownerQuery({
  args: { id: v.id("projects") },
  handler: async (ctx, { id }) => (await getOwnedTrashedProject(ctx, id))._id,
});
