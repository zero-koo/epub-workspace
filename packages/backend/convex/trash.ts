/** 휴지통(docs/ARCHITECTURE.md §5.7, ADR-0023). 휴지통의 프로젝트를 보는 공개 함수는 여기에만 있다. */

import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import { writeAudit } from "./audit.js";
import { startPurge } from "./cleanup/purge.js";
import { stopExports } from "./exports.js";
import { assertBelowProjectLimit } from "./lib/projectLimit.js";
import { getOwned, getOwnedTrashedProject, ownerMutation, ownerQuery } from "./owner.js";

/** 활성 한도(20)의 열 배다. 30일 안에 이보다 많이 버리면 최근에 만든 책부터 보인다. */
const LIST_SIZE = 200;

const target = { projectId: v.id("projects") };

export const move = ownerMutation({
  args: target,
  handler: async (ctx, { projectId }): Promise<null> => {
    const project = await getOwned(ctx, "projects", projectId);
    await ctx.db.patch("projects", projectId, {
      lifecycle: { state: "trashed", deletedAt: Date.now() },
    });
    await stopExports(ctx, projectId);
    await writeAudit(ctx, {
      actor: "user",
      action: "soft-delete",
      notes: "author-request",
      project,
    });
    return null;
  },
});

export type TrashedProject = Pick<Doc<"projects">, "_id" | "title"> & { deletedAt: number };

/** 최근에 버린 것부터 준다. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<TrashedProject[]> => {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_owner_and_state", (q) =>
        q.eq("ownerId", ctx.owner._id).eq("lifecycle.state", "trashed"),
      )
      .order("desc")
      .take(LIST_SIZE);
    return projects
      .flatMap(({ _id, title, lifecycle }) =>
        lifecycle.state === "trashed" ? [{ _id, title, deletedAt: lifecycle.deletedAt }] : [],
      )
      .toSorted((a, b) => b.deletedAt - a.deletedAt);
  },
});

export const restore = ownerMutation({
  args: target,
  handler: async (ctx, { projectId }): Promise<null> => {
    const project = await getOwnedTrashedProject(ctx, projectId);
    await assertBelowProjectLimit(ctx);
    await ctx.db.patch("projects", projectId, { lifecycle: { state: "active" } });
    await writeAudit(ctx, { actor: "user", action: "restore", notes: "author-request", project });
    return null;
  },
});

/** 30일을 기다리지 않고 영구 삭제한다. 되돌릴 수 없다. */
export const purgeNow = ownerMutation({
  args: target,
  handler: async (ctx, { projectId }): Promise<null> => {
    const project = await getOwnedTrashedProject(ctx, projectId);
    await startPurge(ctx, projectId);
    await writeAudit(ctx, {
      actor: "user",
      action: "hard-delete",
      notes: "author-request",
      project,
    });
    return null;
  },
});
