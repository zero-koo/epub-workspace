import { vGoogleProfile } from "@convex-dev/auth/methods/google/server";
import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server.js";
import { currentOwner } from "./owner.js";

/** Convex Auth 가 계정마다 첫 로그인에 한 번 부른다. 받은 프로필은 저장하지 않는다(ADR-0022). */
export const create = internalMutation({
  args: { method: v.object({ name: v.literal("google"), profile: vGoogleProfile }) },
  returns: v.id("users"),
  handler: async (ctx) => await ctx.db.insert("users", {}),
});

/** 로그인한 작가. 로그아웃이면 예외 대신 `null` 이다(ADR-0019). */
// biome-ignore lint/nursery/useConvexAccessControl: 로그인했는지 묻는 함수라 막지 않는다. 부른 사람 자신의 행만 준다.
export const me = query({
  args: {},
  handler: async (ctx) => await currentOwner(ctx),
});
