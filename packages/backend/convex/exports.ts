/** 작가가 부르는 내보내기 함수(docs/ARCHITECTURE.md §10). 작업자가 부르는 함수는 `exportJob.ts` 에 있다. */

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { EXPORT_STATUSES } from "./cleanup/jobs.js";
import { isRunning } from "./jobAccess.js";
import { failJob, startJob } from "./jobs.js";
import { saveSnapshot } from "./lib/exportSnapshot.js";
import { recordJobEnd } from "./lib/jobEnd.js";
import {
  getOwned,
  internalOwnerQuery,
  type OwnerMutationCtx,
  ownerAction,
  ownerMutation,
  ownerQuery,
} from "./owner.js";
import { exportOptionsValidator } from "./schema.js";
import { today } from "./validation.js";

/** 작가 한 명의 하루 한도(docs/REQUIREMENTS.md §7.1). */
const EXPORTS_PER_DAY = 30;
const DOWNLOAD_TTL_MS = 15 * 60 * 1000;
/** 행 하나가 1 MiB 까지라 상태마다 이만큼만 읽는다. 파일이 남아 있는 다섯 개는 언제나 들어온다. */
const LIST_SIZE = 10;

type Progress = Doc<"exports">["progress"];
type Validation = Extract<Progress, { status: "done" }>["validation"];

/**
 * 지금의 책을 내보내기 시작한다. 진행 중인 내보내기가 같은 책과 옵션이면 그 id 를 주고, 아니면 그것을 밀어낸다.
 *
 * 만들 수 없는 책은 `missing-title`, `missing-language`, `no-chapters`, `export-too-large` 로, 하루 한도를 넘으면
 * `export-limit-reached` 로 거절하고 진행 중인 것을 그대로 둔다.
 */
export const begin = ownerMutation({
  args: { projectId: v.id("projects"), options: exportOptionsValidator },
  handler: async (ctx, { projectId, options }): Promise<Id<"exports">> => {
    const project = await getOwned(ctx, "projects", projectId);
    for (const field of ["title", "language"] as const) {
      if (project[field].trim() === "") {
        throw new ConvexError({ code: `missing-${field}` });
      }
    }
    const { projectVersion: baseProjectVersion, updatedAt } = await revisionOf(ctx, projectId);
    const running = await runningExports(ctx, projectId);
    const same = running.find(
      (row) =>
        row.baseProjectVersion === baseProjectVersion &&
        row.options.includeDrafts === options.includeDrafts &&
        row.options.validate === options.validate,
    );
    if (same !== undefined) {
      return same._id;
    }

    await countExport(ctx);
    const exportId = await ctx.db.insert("exports", {
      projectId,
      options,
      baseProjectVersion,
      progress: { status: "pending", deadlineAt: Date.now() },
    });
    await saveSnapshot(ctx, project, {
      exportId,
      includeDrafts: options.includeDrafts,
      modifiedAt: updatedAt,
    });
    await Promise.all(
      running.map(({ _id }) =>
        ctx.db.patch("exports", _id, {
          progress: { status: "superseded", supplantedBy: exportId },
        }),
      ),
    );
    await startJob(ctx, exportId);
    for (const row of running) {
      recordJobEnd({ kind: "export", row, userId: ctx.owner._id, end: { result: "superseded" } });
    }
    return exportId;
  },
});

async function revisionOf(
  { db }: OwnerMutationCtx,
  projectId: Id<"projects">,
): Promise<Doc<"projectRevisions">> {
  const revision = await db
    .query("projectRevisions")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .unique();
  if (revision === null) {
    throw new Error(`projectRevisions 행이 없는 프로젝트: ${projectId}`);
  }
  return revision;
}

/** 프로젝트에 많아야 하나다. 새로 시작하는 mutation 이 앞의 것을 밀어낸다. */
async function runningExports(
  { db }: Pick<OwnerMutationCtx, "db">,
  projectId: Id<"projects">,
): Promise<Doc<"exports">[]> {
  const rows = await Promise.all(
    EXPORT_STATUSES.map((status) =>
      db
        .query("exports")
        .withIndex("by_project_and_status", (q) =>
          q.eq("projectId", projectId).eq("progress.status", status),
        )
        .first(),
    ),
  );
  return rows.filter((row) => row !== null);
}

/** 책을 휴지통으로 옮기는 mutation 이 부른다. 작업자는 「끝남」을 듣고 멈추므로, 두면 되살린 책의 내보내기가 멈춰 있다. */
export async function stopExports(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  const running = await runningExports(ctx, projectId);
  await Promise.all(
    running
      .filter(isRunning)
      .map(async (row) => await failJob(ctx, { kind: "export", row }, "project-trashed")),
  );
}

/** 오늘(UTC)의 내보내기를 하나 센다. 한도가 찼으면 예외다. */
async function countExport({ db, owner }: OwnerMutationCtx): Promise<void> {
  const date = today();
  const day = await db
    .query("usageDays")
    .withIndex("by_owner_and_date", (q) => q.eq("ownerId", owner._id).eq("date", date))
    .unique();
  const count = day?.exports ?? 0;
  if (count >= EXPORTS_PER_DAY) {
    throw new ConvexError({ code: "export-limit-reached" });
  }
  await (day === null
    ? db.insert("usageDays", { ownerId: owner._id, date, exports: 1, validations: 0 })
    : db.patch("usageDays", day._id, { exports: count + 1 }));
}

/** 작가에게 보이는 내보내기. `Result` 는 끝난 내보내기에 붙는 검증 결과의 모양이다. */
interface ExportView<Result> {
  exportId: Id<"exports">;
  startedAt: number;
  options: Doc<"exports">["options"];
  progress:
    | { status: (typeof EXPORT_STATUSES)[number] }
    | { status: "done"; finishedAt: number; hasFile: boolean; validation: Result }
    | Extract<Progress, { status: "failed" | "superseded" }>;
}

/** 토큰의 해시는 내보내지 않는다. */
function view<Result>(
  { _id: exportId, _creationTime: startedAt, options, progress }: Doc<"exports">,
  viewValidation: (validation: Validation) => Result,
): ExportView<Result> {
  return { exportId, startedAt, options, progress: viewProgress(progress, viewValidation) };
}

function viewProgress<Result>(
  progress: Progress,
  viewValidation: (validation: Validation) => Result,
): ExportView<Result>["progress"] {
  if ("deadlineAt" in progress) {
    return { status: progress.status };
  }
  if (progress.status !== "done") {
    return progress;
  }
  const { status, finishedAt, assetId, validation } = progress;
  return {
    status,
    finishedAt,
    hasFile: assetId !== undefined,
    validation: viewValidation(validation),
  };
}

/** 진행을 구독한다. `superseded` 면 `supplantedBy` 를 따라간다. 끝나면 검증이 알린 문제까지 모두 준다. */
export const get = ownerQuery({
  args: { exportId: v.id("exports") },
  handler: async (ctx, { exportId }): Promise<ExportView<Validation>> =>
    view(await getOwned(ctx, "exports", exportId), (validation) => validation),
});

interface ValidationSummary {
  status: Validation["status"];
  errors: number;
  warnings: number;
}

const summarize = ({ status, issues }: Validation): ValidationSummary => ({
  status,
  errors: issues.filter(({ severity }) => severity === "fatal" || severity === "error").length,
  warnings: issues.filter(({ severity }) => severity === "warning").length,
});

const LISTED_STATUSES = [...EXPORT_STATUSES, "done", "failed"] as const;

/** 최근 것부터 준다. 끝난 것과 실패한 것은 저마다 열 개까지다. 밀려난 것은 뺀다. 새 내보내기가 그 자리를 잇는다. */
export const list = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<ExportView<ValidationSummary>[]> => {
    await getOwned(ctx, "projects", projectId);
    const rows = await Promise.all(
      LISTED_STATUSES.map((status) =>
        ctx.db
          .query("exports")
          .withIndex("by_project_and_status", (q) =>
            q.eq("projectId", projectId).eq("progress.status", status),
          )
          .order("desc")
          .take(LIST_SIZE),
      ),
    );
    return rows
      .flat()
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((row) => view(row, summarize));
  },
});

/** 누를 때마다 15분 동안 받을 수 있는 주소를 새로 준다. 끝나지 않았거나 파일을 지운 내보내기는 `export-file-gone` 이다. */
export const getDownloadUrl = ownerAction({
  args: { exportId: v.id("exports") },
  returns: v.string(),
  handler: async (ctx, { exportId }): Promise<string> => {
    const pathname = await ctx.runQuery(internal.exports.pathnameOf, { exportId });
    const [url] = await ctx.runAction(internal.blobStore.signGets, {
      pathnames: [pathname],
      expiresAt: Date.now() + DOWNLOAD_TTL_MS,
    });
    if (url === undefined) {
      throw new Error("Blob 이 답하지 않았다");
    }
    return url;
  },
});

export const pathnameOf = internalOwnerQuery({
  args: { exportId: v.id("exports") },
  handler: async (ctx, { exportId }): Promise<string> => {
    const { progress } = await getOwned(ctx, "exports", exportId);
    if (progress.status !== "done" || progress.assetId === undefined) {
      throw new ConvexError({ code: "export-file-gone" });
    }
    const { fileId } = await getOwned(ctx, "assets", progress.assetId);
    return (await getOwned(ctx, "files", fileId)).pathname;
  },
});
