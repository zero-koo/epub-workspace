/** 작업 래퍼를 확인하려고 테스트에서만 두는 함수. 배포에는 들어가지 않는다. */

import { type ApiFromModules, anyApi } from "convex/server";
import { v } from "convex/values";
import type { MutationCtx } from "../convex/_generated/server.js";
import { internalMutation } from "../convex/_generated/server.js";
import {
  getInJob,
  internalJobMutation,
  type Job,
  jobAction,
  jobIdValidator,
  jobMutation,
  jobQuery,
} from "../convex/jobAccess.js";
import { startJob } from "../convex/jobs.js";

const steps = (
  anyApi as unknown as ApiFromModules<{
    jobProbe: { writeStep: typeof writeStep; supersede: typeof supersede };
  }>
).jobProbe;

const seen = ({ kind, row, project }: Job) => ({ kind, id: row._id, projectId: project?._id });

/** 흔적이 남는 쓰기. */
const leaveMark = async ({ db }: Pick<MutationCtx, "db">) => await db.insert("users", {});

export const start = internalMutation({
  args: { jobId: jobIdValidator },
  handler: async (ctx, { jobId }) => await startJob(ctx, jobId),
});

export const read = jobQuery({ args: {}, handler: ({ job }) => seen(job) });

export const write = jobMutation({
  args: {},
  handler: async (ctx) => {
    await leaveMark(ctx);
    return seen(ctx.job);
  },
});

export const writeStep = internalJobMutation({
  args: {},
  handler: async (ctx) => {
    await leaveMark(ctx);
    return seen(ctx.job);
  },
});

export const supersede = internalMutation({
  args: { exportId: v.id("exports") },
  handler: async ({ db }, { exportId }) =>
    await db.patch("exports", exportId, {
      progress: { status: "superseded", supplantedBy: exportId },
    }),
});

export const act = jobAction({
  args: { supersedeFirst: v.optional(v.id("exports")) },
  handler: async (ctx, { supersedeFirst }) => {
    if (supersedeFirst !== undefined) {
      await ctx.runMutation(steps.supersede, { exportId: supersedeFirst });
    }
    const step: unknown = await ctx.runMutation(steps.writeStep, ctx.credentials);
    return { ...seen(ctx.job), hasDb: "db" in ctx, step };
  },
});

export const passOn = jobAction({
  args: { supersedeFirst: v.id("exports") },
  handler: async (ctx, { supersedeFirst }) => {
    await ctx.runMutation(steps.supersede, { exportId: supersedeFirst });
    const step = await ctx.runMutation(steps.writeStep, ctx.credentials);
    return step.ended ? step : step.value;
  },
});

export const get = jobQuery({
  args: {
    target: v.union(
      v.object({ table: v.literal("chapters"), id: v.id("chapters") }),
      v.object({ table: v.literal("chapterVersions"), id: v.id("chapterVersions") }),
      v.object({ table: v.literal("chapterBodies"), id: v.id("chapterBodies") }),
      v.object({ table: v.literal("assets"), id: v.id("assets") }),
      v.object({ table: v.literal("files"), id: v.id("files") }),
    ),
  },
  handler: async (ctx, { target }) => (await getInJob(ctx, target.table, target.id))._id,
});
