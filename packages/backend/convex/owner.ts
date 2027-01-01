/**
 * 소유자 module(ADR-0019). 신원을 읽는 곳은 여기 하나다.
 *
 * 공개 함수는 `ownerQuery`·`ownerMutation`·`ownerAction` 으로만 선언하고, 문서는 `getOwned` 로만 가져온다.
 */

import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import {
  customAction,
  customCtx,
  customMutation,
  customQuery,
} from "convex-helpers/server/customFunctions";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server.js";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server.js";
import { unloggedArgs } from "./lib/unloggedArgs.js";

export type Owner = Doc<"users">;
export type OwnerQueryCtx = QueryCtx & { owner: Owner };
export type OwnerMutationCtx = MutationCtx & { owner: Owner };
/** `db` 가 없다. 문서는 `internalOwnerQuery`·`internalOwnerMutation` 을 불러 가져온다. */
export type OwnerActionCtx = ActionCtx & { owner: Owner };

type OwnerReader = Pick<OwnerQueryCtx, "db" | "owner">;

type IdentityReader = Pick<QueryCtx, "auth" | "db" | "runQuery">;

/** 로그아웃이면 `null` 이다. `users.me` 만 바로 부르고, 나머지 함수는 아래 래퍼를 쓴다. */
export async function currentOwner(ctx: IdentityReader): Promise<Owner | null> {
  const userId = await getAuthUserId(ctx);
  return userId === null ? null : await ctx.db.get("users", userId);
}

async function resolveOwner(ctx: IdentityReader): Promise<Owner> {
  const owner = await currentOwner(ctx);
  if (owner === null) {
    throw new ConvexError({ code: "unauthenticated" });
  }
  return owner;
}

/** action 에는 `db` 가 없어 `ownerAction` 이 이것을 불러 소유자를 얻는다. */
export const resolve = internalQuery({
  args: {},
  handler: async (ctx): Promise<Owner> => await resolveOwner(ctx),
});

const withOwner = customCtx(async (ctx: IdentityReader) => ({
  owner: await resolveOwner(ctx),
}));

export const ownerQuery = customQuery(unloggedArgs(query), withOwner);
export const ownerMutation = customMutation(unloggedArgs(mutation), withOwner);
export const ownerAction = customAction(
  unloggedArgs(action),
  customCtx(
    async (ctx: Pick<ActionCtx, "runQuery">): Promise<{ owner: Owner }> => ({
      owner: await ctx.runQuery(internal.owner.resolve, {}),
    }),
  ),
);

/** `ownerAction` 이 부르는 단계. Convex 가 신원을 넘겨주므로 부른 action 과 같은 소유자를 본다. */
export const internalOwnerQuery = customQuery(unloggedArgs(internalQuery), withOwner);
export const internalOwnerMutation = customMutation(unloggedArgs(internalMutation), withOwner);

const isOwnProject = (
  { owner }: OwnerReader,
  project: Doc<"projects"> | null,
  state: "active" | "trashed",
): project is Doc<"projects"> =>
  project?.ownerId === owner._id && project.lifecycle.state === state;

const inActiveProject = async (ctx: OwnerReader, { projectId }: { projectId: Id<"projects"> }) =>
  isOwnProject(ctx, await ctx.db.get("projects", projectId), "active");

type OwnedTable =
  | "projects"
  | "chapters"
  | "chapterVersions"
  | "chapterBodies"
  | "assets"
  | "exports"
  | "files"
  | "imports"
  | "clips";

/** 테이블마다 이 문서가 `ctx.owner` 의 것인지 확인하는 법. */
const isOwned: {
  [Table in OwnedTable]: (ctx: OwnerReader, doc: Doc<Table>) => Promise<boolean> | boolean;
} = {
  projects: (ctx, project) => isOwnProject(ctx, project, "active"),
  chapters: inActiveProject,
  chapterVersions: inActiveProject,
  chapterBodies: inActiveProject,
  assets: inActiveProject,
  exports: inActiveProject,
  // 가져오기의 원본은 프로젝트가 생기기 전까지 `projectId` 가 없다.
  files: async (ctx, { ownerId, projectId }) =>
    ownerId === ctx.owner._id &&
    (projectId === undefined || (await inActiveProject(ctx, { projectId }))),
  // 프로젝트가 없거나 `importing` 인 동안에도 진행과 실패 이유를 보여야 한다.
  imports: (ctx, { ownerId }) => ownerId === ctx.owner._id,
  clips: (ctx, { ownerId }) => ownerId === ctx.owner._id,
};

// 없음, 남의 것, 활성이 아님을 구별하면 그 id 가 있는지 새어 나간다.
const notFound = () => new ConvexError({ code: "not-found" });

/** 고칠 문서뿐 아니라 인자로 받은 참조도 이것으로 가져온다. */
export async function getOwned<Table extends OwnedTable>(
  ctx: OwnerReader,
  table: Table,
  id: Id<Table>,
): Promise<Doc<Table>> {
  const doc: Doc<Table> | null = await ctx.db.get(table, id);
  if (doc === null || !(await isOwned[table](ctx, doc))) {
    throw notFound();
  }
  return doc;
}

/** 휴지통 함수만 쓴다(ADR-0023). */
export async function getOwnedTrashedProject(
  ctx: OwnerReader,
  id: Id<"projects">,
): Promise<Doc<"projects">> {
  const project = await ctx.db.get("projects", id);
  if (!isOwnProject(ctx, project, "trashed")) {
    throw notFound();
  }
  return project;
}
