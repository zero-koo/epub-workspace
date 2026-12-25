import type { Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";

/** 프로젝트를 만드는 mutation 이 부른다. 프로젝트마다 `projectRevisions` 행이 언제나 하나 있다. */
export async function startProjectRevision(
  { db }: Pick<MutationCtx, "db">,
  projectId: Id<"projects">,
): Promise<void> {
  await db.insert("projectRevisions", { projectId, projectVersion: 1, updatedAt: Date.now() });
}

/** 챕터나 메타데이터를 실제로 바꾼 mutation 이 한 번 부른다(docs/ARCHITECTURE.md §5.1). */
export async function bumpProjectVersion(
  { db }: Pick<MutationCtx, "db">,
  projectId: Id<"projects">,
): Promise<void> {
  const revision = await db
    .query("projectRevisions")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .unique();
  if (revision === null) {
    throw new Error(`projectRevisions 행이 없는 프로젝트: ${projectId}`);
  }
  await db.patch("projectRevisions", revision._id, {
    projectVersion: revision.projectVersion + 1,
    updatedAt: Date.now(),
  });
}
