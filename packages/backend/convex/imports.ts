/**
 * 작가가 부르는 가져오기(docs/ARCHITECTURE.md §7.1). 작업자가 부르는 함수는 `importJob.ts` 에 있다.
 *
 * 드러내기 전의 프로젝트는 여기서도 보이지 않는다.
 */

import { ConvexError, type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { UPLOAD_TTL_MS } from "./assets.js";
import {
  deleteFiles,
  fileHeadValidator,
  type ReservedFile,
  registerFiles,
  renewUpload,
  reserveFiles,
} from "./files.js";
import { startJob } from "./jobs.js";
import { recordJobEnd } from "./lib/jobEnd.js";
import {
  assertBelowImportLimit,
  assertBelowProjectLimit,
  runningImportsOf,
} from "./lib/projectLimit.js";
import {
  getOwned,
  internalOwnerMutation,
  internalOwnerQuery,
  type OwnerQueryCtx,
  ownerAction,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

/** 압축 업로드 상한(docs/REQUIREMENTS.md §7.2). */
const MAX_SOURCE_BYTES = 80_000_000;
const MAX_KEY_CHARACTERS = 100;
/** `list` 가 끝난 것과 실패한 것을 저마다 주는 수. 행 하나가 1 MiB 까지라 더 늘리면 읽기 한도(16 MiB)에 가까워진다. */
const RECENT = 5;

const statusValidator = literals(
  "awaiting-upload",
  "pending",
  "parsing",
  "persisting",
  "done",
  "failed",
  "duplicate",
);
type Status = Infer<typeof statusValidator>;

const target = { importId: v.id("imports") };
const requestFields = { byteSize: v.number(), requestKey: v.string() };

/**
 * 가져오기를 만들고 원본을 한 번 올릴 수 있는 10분 주소를 준다. `requestKey` 는 브라우저가 파일을 한 번 고를 때마다 만든다.
 *
 * 같은 키로 다시 부르면 앞의 가져오기를 준다. 아직 올리기를 기다리고 있으면 같은 파일의 주소를 새로 주고, 아니면
 * `uploadUrl` 이 `null` 이다.
 */
export const requestUpload = ownerAction({
  args: requestFields,
  returns: v.object({ importId: v.id("imports"), uploadUrl: v.union(v.string(), v.null()) }),
  handler: async (ctx, args): Promise<{ importId: Id<"imports">; uploadUrl: string | null }> => {
    const { importId, put } = await ctx.runMutation(internal.imports.reserve, args);
    if (put === null) {
      return { importId, uploadUrl: null };
    }
    const [uploadUrl] = await ctx.runAction(internal.blobStore.signPuts, { puts: [put] });
    if (uploadUrl === undefined) {
      throw new Error("Blob 이 주소를 주지 않았다");
    }
    return { importId, uploadUrl };
  },
});

interface Reserved {
  importId: Id<"imports">;
  put: ReservedFile["put"] | null;
}

export const reserve = internalOwnerMutation({
  args: requestFields,
  handler: async (ctx, { byteSize, requestKey }): Promise<Reserved> => {
    if (requestKey === "" || requestKey.length > MAX_KEY_CHARACTERS) {
      throw new ConvexError({ code: "invalid-request-key" });
    }
    const uploadExpiresAt = Date.now() + UPLOAD_TTL_MS;
    const known = await ctx.db
      .query("imports")
      .withIndex("by_owner_and_request_key", (q) =>
        q.eq("ownerId", ctx.owner._id).eq("requestKey", requestKey),
      )
      .unique();
    if (known !== null) {
      const file = await waitingFile(ctx, known);
      return { importId: known._id, put: file && (await renewUpload(ctx, file, uploadExpiresAt)) };
    }

    if (byteSize > MAX_SOURCE_BYTES) {
      throw new ConvexError({ code: "file-too-large" });
    }
    await assertBelowImportLimit(ctx);
    await assertBelowProjectLimit(ctx);
    const [reserved] = await reserveFiles(ctx, { ownerId: ctx.owner._id, uploadExpiresAt }, [
      { kind: "source-epub", contentType: "application/epub+zip", byteSize },
    ]);
    if (reserved === undefined) {
      throw new Error("예약한 파일이 없다");
    }
    const importId = await ctx.db.insert("imports", {
      ownerId: ctx.owner._id,
      requestKey,
      fileId: reserved.fileId,
      progress: { status: "awaiting-upload" },
      warnings: [],
      omittedWarnings: 0,
    });
    return { importId, put: reserved.put };
  },
});

/** 올라오기를 기다리는 원본. 이미 시작했거나 끝난 가져오기면 `null` 이다. */
async function waitingFile(
  { db }: Pick<OwnerQueryCtx, "db">,
  { progress, fileId }: Doc<"imports">,
): Promise<Doc<"files"> | null> {
  return progress.status === "awaiting-upload" && fileId !== undefined
    ? await db.get("files", fileId)
    : null;
}

/**
 * 원본을 다 올린 뒤에 부른다. 파일을 확인해 등록하고 작업자를 부른다. 지금 상태를 준다.
 *
 * 이미 시작했거나 끝난 가져오기면 아무것도 바꾸지 않는다. 파일이 아직 없으면 `file-not-uploaded` 이고 다시 올릴 수 있다.
 */
export const begin = ownerAction({
  args: target,
  returns: statusValidator,
  handler: async (ctx, { importId }): Promise<Status> => {
    const { status, pathname } = await ctx.runQuery(internal.imports.uploadToBegin, { importId });
    if (pathname === null) {
      return status;
    }
    const [head] = await ctx.runAction(internal.blobStore.heads, { pathnames: [pathname] });
    if (!head) {
      throw new ConvexError({ code: "file-not-uploaded" });
    }
    return await ctx.runMutation(internal.imports.start, { importId, head });
  },
});

export const uploadToBegin = internalOwnerQuery({
  args: target,
  handler: async (ctx, { importId }): Promise<{ status: Status; pathname: string | null }> => {
    const row = await getOwned(ctx, "imports", importId);
    const file = await waitingFile(ctx, row);
    return { status: row.progress.status, pathname: file?.pathname ?? null };
  },
});

export const start = internalOwnerMutation({
  args: { ...target, head: fileHeadValidator },
  handler: async (ctx, { importId, head }): Promise<Status> => {
    const row = await getOwned(ctx, "imports", importId);
    const file = await waitingFile(ctx, row);
    if (file === null) {
      return row.progress.status;
    }
    if (head.byteSize === 0 || head.byteSize > file.byteSize) {
      const error = head.byteSize === 0 ? "file-empty" : "file-too-large";
      await ctx.db.patch("imports", importId, {
        progress: { status: "failed", finishedAt: Date.now(), error },
      });
      await deleteFiles(ctx, [file._id]);
      recordJobEnd({ kind: "import", row, userId: row.ownerId, end: { result: "failed", error } });
      return "failed";
    }
    await registerFiles(ctx, [{ fileId: file._id, head }]);
    await startJob(ctx, importId);
    return "pending";
  },
});

/** 올리기에 실패했거나 그만뒀을 때 부른다. 이미 시작한 가져오기는 멈추지 않는다. 지금 상태를 준다. */
export const cancel = ownerMutation({
  args: target,
  returns: statusValidator,
  handler: async (ctx, { importId }): Promise<Status> => {
    const row = await getOwned(ctx, "imports", importId);
    const file = await waitingFile(ctx, row);
    if (file === null) {
      return row.progress.status;
    }
    // 이 파일을 기다리던 가져오기를 함께 실패로 끝낸다.
    await deleteFiles(ctx, [file._id]);
    return "failed";
  },
});

type Progress = Doc<"imports">["progress"];

export type ImportView = Pick<Doc<"imports">, "warnings" | "omittedWarnings"> & {
  progress:
    | { status: Exclude<Status, "done" | "duplicate" | "failed"> }
    | (Extract<Progress, { status: "done" }> & { projectId: Id<"projects"> })
    | Extract<Progress, { status: "duplicate" | "failed" }>;
};

/** 화면이 구독한다. `duplicate` 면 `duplicateOf` 를 대신 구독한다. 프로젝트의 id 는 드러낸 뒤에만 준다. */
export const get = ownerQuery({
  args: target,
  handler: async (ctx, { importId }): Promise<ImportView> => {
    const { progress, projectId, warnings, omittedWarnings } = await getOwned(
      ctx,
      "imports",
      importId,
    );
    return { progress: visible(progress, projectId), warnings, omittedWarnings };
  },
});

function visible(
  progress: Progress,
  projectId: Id<"projects"> | undefined,
): ImportView["progress"] {
  switch (progress.status) {
    case "done":
      if (projectId === undefined) {
        throw new Error("프로젝트 없이 끝난 가져오기");
      }
      return { ...progress, projectId };
    case "failed":
    case "duplicate":
      return progress;
    default:
      // 토큰의 해시와 마감을 뺀다.
      return { status: progress.status };
  }
}

/** 진행 창의 한 줄(docs/SCREENS.md §7). */
export type ImportSummary = { importId: Id<"imports"> } & (
  | { status: Exclude<Status, "done" | "duplicate" | "failed"> }
  | {
      status: "done";
      finishedAt: number;
      projectId: Id<"projects">;
      title: string;
      warningCount: number;
    }
  | Extract<Progress, { status: "failed" }>
);

/**
 * 새로고침한 화면이 자기 가져오기를 다시 찾는다. 진행 중인 것 모두와 끝난 것, 실패한 것을 최근 다섯 건씩, 최근에 시작한
 * 것부터 준다. 책이 휴지통에 있는 것은 고른 뒤에 빼므로 다섯보다 적을 수 있다.
 */
export const list = ownerQuery({
  args: {},
  handler: async (ctx): Promise<ImportSummary[]> => {
    const ownerId = ctx.owner._id;
    const recent = async (status: "done" | "failed") =>
      await ctx.db
        .query("imports")
        .withIndex("by_owner_and_status", (q) =>
          q.eq("ownerId", ownerId).eq("progress.status", status),
        )
        .order("desc")
        .take(RECENT);
    const rows = await Promise.all([
      runningImportsOf(ctx, ownerId),
      recent("done"),
      recent("failed"),
    ]);
    const summaries = await Promise.all(
      rows
        .flat()
        .toSorted((a, b) => b._creationTime - a._creationTime)
        .map(async (row) => await summarize(ctx, row)),
    );
    return summaries.filter((summary) => summary !== null);
  },
});

/** 작가가 볼 수 없는 책을 만든 가져오기면 `null` 이다. */
async function summarize(
  { db }: Pick<OwnerQueryCtx, "db">,
  { _id: importId, progress, projectId, warnings, omittedWarnings }: Doc<"imports">,
): Promise<ImportSummary | null> {
  const view = visible(progress, projectId);
  switch (view.status) {
    case "done": {
      const project = await db.get("projects", view.projectId);
      return project?.lifecycle.state === "active"
        ? {
            ...{ importId, ...view, title: project.title },
            warningCount: warnings.length + omittedWarnings,
          }
        : null;
    }
    case "duplicate":
      return null;
    default:
      return { importId, ...view };
  }
}

/** 이 책을 만든 가져오기. 새로 만든 책이면 `null` 이다. */
export const ofProject = ownerQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<Id<"imports"> | null> => {
    await getOwned(ctx, "projects", projectId);
    const row = await ctx.db
      .query("imports")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .unique();
    return row?._id ?? null;
  },
});
