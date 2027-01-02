/**
 * 작업자가 내보내기를 만들며 부르는 함수(docs/ARCHITECTURE.md §10.2). 부르는 순서도 거기 있다.
 *
 * 작업자가 잡는 일은 `jobs.claim` 이 한다. 답이 `ended` 면 작업자는 멈춘다.
 */

import type { BookStyle } from "@epub/epub/book-style";
import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import {
  deleteFiles,
  fileHeadValidator,
  type ReservedFile,
  registerFiles,
  reserveFiles,
} from "./files.js";
import {
  type ENDED,
  getInJob,
  internalJobMutation,
  type Job,
  type JobAnswer,
  type JobMutationCtx,
  jobAction,
  jobMutation,
  jobQuery,
} from "./jobAccess.js";
import { exportErrorValidator, failJob } from "./jobs.js";
import {
  type ExportedChapter,
  snapshotBook,
  snapshotChapters,
  snapshotToc,
} from "./lib/exportSnapshot.js";
import { recordJobEnd } from "./lib/jobEnd.js";
import type { FlatTocEntry } from "./lib/toc.js";
import { epubcheckCode, record } from "./log.js";
import { validationIssueValidator } from "./schema.js";

/** 프로젝트마다 남기는 파일(docs/REQUIREMENTS.md §5.6). */
const KEPT_FILES = 5;
/** 파일은 하나씩 늘어 보통 하나만 넘친다. 행 하나가 1 MiB 까지라 더 많이 고치지 않는다. */
const EXPIRED_BATCH = 3;
/** 방금 내준 다운로드 주소가 만료될 때까지 기다린다. */
const FILE_DELETION_DELAY_MS = 15 * 60 * 1000;
/** `blobStore` 가 한 번에 서명하는 수와 같다. */
const MAX_URLS = 100;

function exportOf(job: Job): Extract<Job, { kind: "export" }> {
  if (job.kind !== "export") {
    throw new ConvexError({ code: "not-found" });
  }
  return job;
}

export interface ExportedBook {
  /** `bookIdentifier` 에 넘긴다. */
  projectId: Id<"projects">;
  /** 책을 마지막으로 고친 시각. 책의 수정 시각으로 쓴다. 고치지 않은 책을 다시 내보내면 바이트가 같다. */
  modifiedAt: number;
  title: string;
  language: string;
  metadata: Doc<"projects">["metadata"];
  /** 없으면 `buildEpub` 이 「기본」으로 만든다. */
  style?: BookStyle;
  coverAssetId: Id<"assets"> | null;
  fontAssetIds: Id<"assets">[];
  /** `nestToc` 에 넘긴다. `null` 이면 챕터 제목으로 만드는 책이다. */
  toc: FlatTocEntry[] | null;
}

/** 시작한 시점의 책에서 본문을 뺀 것. */
export const readBook = jobQuery({
  args: {},
  handler: async (ctx): Promise<ExportedBook> => {
    const { row } = exportOf(ctx.job);
    const { modifiedAt, title, language, metadata, style, coverAssetId, fonts } =
      await snapshotBook(ctx, row._id);
    return {
      projectId: row.projectId,
      modifiedAt,
      title,
      language,
      metadata,
      ...(style !== undefined && { style }),
      coverAssetId: coverAssetId ?? null,
      fontAssetIds: fonts.map(({ assetId }) => assetId),
      toc: await snapshotToc(ctx, row),
    };
  },
});

/** 시작한 시점의 본문을 약 4 MB 씩 준다. `from` 은 0 부터 시작해 받은 `next` 를 넘긴다. `next` 가 `null` 이면 끝이다. */
export const readChapters = jobQuery({
  args: { from: v.number() },
  handler: async (ctx, { from }): Promise<{ chapters: ExportedChapter[]; next: number | null }> =>
    await snapshotChapters(ctx, exportOf(ctx.job).row, from),
});

interface AssetUrl {
  assetId: Id<"assets">;
  mediaType: string;
  url: string;
}

const assetsFields = { assetIds: v.array(v.id("assets")) };

/** 본문의 이미지, 표지, 폰트를 마감까지 읽을 수 있는 주소를 받은 순서대로 준다. 한 번에 100개까지다. */
export const getAssetUrls = jobAction({
  args: assetsFields,
  handler: async (ctx, { assetIds }): Promise<AssetUrl[] | typeof ENDED> => {
    if (assetIds.length > MAX_URLS) {
      throw new ConvexError({ code: "too-many-assets" });
    }
    const found: JobAnswer<(Omit<AssetUrl, "url"> & { pathname: string })[]> =
      await ctx.runMutation(internal.exportJob.findAssets, { ...ctx.credentials, assetIds });
    if (found.ended) {
      return found;
    }
    const urls = await ctx.runAction(internal.blobStore.signGets, {
      pathnames: found.value.map(({ pathname }) => pathname),
      expiresAt: ctx.job.row.progress.deadlineAt,
    });
    return found.value.map(({ assetId, mediaType }, index): AssetUrl => {
      const url = urls[index];
      if (url === undefined) {
        throw new Error("Blob 의 답이 물은 수와 다르다");
      }
      return { assetId, mediaType, url };
    });
  },
});

export const findAssets = internalJobMutation({
  args: assetsFields,
  handler: async (ctx, { assetIds }): Promise<(Omit<AssetUrl, "url"> & { pathname: string })[]> => {
    const { fonts } = await snapshotBook(ctx, exportOf(ctx.job).row._id);
    return await Promise.all(
      assetIds.map(async (assetId) => {
        // 시작한 뒤에 지운 폰트는 에셋이 없고 파일만 남아 있다.
        const { fileId, contentType: mediaType } =
          fonts.find((font) => font.assetId === assetId) ??
          (await getInJob(ctx, "assets", assetId));
        const { pathname } = await getInJob(ctx, "files", fileId);
        return { assetId, mediaType, pathname };
      }),
    );
  },
});

/**
 * 결과물의 해시를 적고 검증할지 정한다. 검증을 끈 내보내기도 부른다. `isNeeded` 면 epubcheck 를 돌리고 결과를
 * `saveValidation` 으로 보낸다.
 *
 * 다시 불러도 하루 한도에서 한 번만 센다.
 */
export const startValidation = jobMutation({
  args: { sha256: v.string() },
  handler: async (ctx, { sha256 }): Promise<{ isNeeded: boolean }> => {
    const { row } = exportOf(ctx.job);
    const { progress } = row;
    const isCached = (await ctx.runQuery(internal.validation.cachedResult, { sha256 })) !== null;
    const skipped =
      progress.status === "validating" ? progress.skipped : await whySkipped(ctx, row, isCached);
    if (progress.status !== "validating") {
      const answer = skipped ?? (isCached ? "cached" : "run");
      record({ event: "epubcheck.requested", jobId: row._id, answer });
    }
    const { deadlineAt, tokenHash } = progress;
    await ctx.db.patch("exports", row._id, {
      progress: {
        status: "validating",
        deadlineAt,
        sha256,
        ...(tokenHash !== undefined && { tokenHash }),
        ...(skipped !== undefined && { skipped }),
      },
    });
    return { isNeeded: skipped === undefined && !isCached };
  },
});

async function whySkipped(
  ctx: MutationCtx,
  { options, projectId }: Doc<"exports">,
  isCached: boolean,
): Promise<"skipped-by-user" | "skipped-rate-limited" | undefined> {
  if (!options.validate) {
    return "skipped-by-user";
  }
  if (isCached || (await ctx.runMutation(internal.validation.claimRun, { projectId }))) {
    return;
  }
  return "skipped-rate-limited";
}

function validatingProgress({ job }: Pick<JobMutationCtx, "job">) {
  const { progress } = exportOf(job).row;
  if (progress.status !== "validating") {
    throw new ConvexError({ code: "validation-not-started" });
  }
  return progress;
}

/** epubcheck 가 알린 문제를 적는다. 돌리지 못했으면 부르지 않고 `finish` 로 간다. */
export const saveValidation = jobMutation({
  args: { issues: v.array(validationIssueValidator), omittedIssues: v.number() },
  handler: async (ctx, result): Promise<null> => {
    const { sha256, skipped } = validatingProgress(ctx);
    if (skipped !== undefined) {
      throw new ConvexError({ code: "validation-skipped" });
    }
    const { issues, omittedIssues } = result;
    await ctx.runMutation(internal.validation.storeResult, { sha256, issues, omittedIssues });
    const byCode = issues
      .filter(isFailing)
      .map(({ code }) => ({ code: epubcheckCode(code), count: 1 }));
    if (byCode.length > 0) {
      const { _id: jobId } = exportOf(ctx.job).row;
      record({ event: "epubcheck.errors_by_code", jobId, byCode, omitted: omittedIssues });
    }
    return null;
  },
});

const uploadFields = { byteSize: v.number() };

/** 결과물을 PUT 한 번으로 올릴 주소. `byteSize` 는 정확한 크기다. 작가의 저장 한도를 넘으면 `file-quota-exceeded` 다. */
export const requestUpload = jobAction({
  args: uploadFields,
  handler: async (
    ctx,
    { byteSize },
  ): Promise<{ fileId: Id<"files">; uploadUrl: string } | typeof ENDED> => {
    const reserved: JobAnswer<ReservedFile> = await ctx.runMutation(
      internal.exportJob.reserveUpload,
      { ...ctx.credentials, byteSize },
    );
    if (reserved.ended) {
      return reserved;
    }
    const { fileId, put } = reserved.value;
    const [uploadUrl] = await ctx.runAction(internal.blobStore.signPuts, { puts: [put] });
    if (uploadUrl === undefined) {
      throw new Error("Blob 이 답하지 않았다");
    }
    return { fileId, uploadUrl };
  },
});

export const reserveUpload = internalJobMutation({
  args: uploadFields,
  handler: async (ctx, { byteSize }): Promise<ReservedFile> => {
    const { row, project } = exportOf(ctx.job);
    const [reserved] = await reserveFiles(
      ctx,
      {
        ownerId: project.ownerId,
        projectId: project._id,
        uploadExpiresAt: row.progress.deadlineAt,
      },
      [{ kind: "export-epub", contentType: "application/epub+zip", byteSize }],
    );
    if (reserved === undefined) {
      throw new Error("예약한 파일이 없다");
    }
    return reserved;
  },
});

const fileFields = { fileId: v.id("files") };

/** 올린 파일을 확인하고 내보내기를 끝낸다. 검증 결과를 보내지 않았으면 `failed-to-run` 으로 적는다. */
export const finish = jobAction({
  args: fileFields,
  handler: async (ctx, { fileId }): Promise<typeof ENDED | null> => {
    const target = { ...ctx.credentials, fileId };
    const found: JobAnswer<string> = await ctx.runMutation(internal.exportJob.findUpload, target);
    if (found.ended) {
      return found;
    }
    const [head] = await ctx.runAction(internal.blobStore.heads, { pathnames: [found.value] });
    if (!head) {
      throw new ConvexError({ code: "file-not-uploaded" });
    }
    const completed: JobAnswer<null> = await ctx.runMutation(internal.exportJob.complete, {
      ...target,
      head,
    });
    return completed.ended ? completed : completed.value;
  },
});

async function getUpload(ctx: JobMutationCtx, fileId: Id<"files">): Promise<Doc<"files">> {
  const file = await getInJob(ctx, "files", fileId);
  if (file.kind !== "export-epub") {
    throw new ConvexError({ code: "not-found" });
  }
  return file;
}

export const findUpload = internalJobMutation({
  args: fileFields,
  handler: async (ctx, { fileId }): Promise<string> => (await getUpload(ctx, fileId)).pathname,
});

/** 파일, 에셋, 내보내기를 한 트랜잭션에서 바꾼다. 그 전에 밀려난 내보내기는 여기 오지 못해 에셋이 없다. */
export const complete = internalJobMutation({
  args: { ...fileFields, head: fileHeadValidator },
  handler: async (ctx, { fileId, head }): Promise<null> => {
    const { row, project } = exportOf(ctx.job);
    const { byteSize, contentType, kind } = await getUpload(ctx, fileId);
    const progress = validatingProgress(ctx);
    if (head.byteSize !== byteSize) {
      throw new ConvexError({ code: "file-size-mismatch" });
    }
    await registerFiles(ctx, [{ fileId, head, sha256: progress.sha256 }]);
    const assetId = await ctx.db.insert("assets", {
      projectId: project._id,
      kind,
      fileId,
      uploadFileId: fileId,
      contentType,
    });
    const validation = await validationOf(ctx, progress);
    await ctx.db.patch("exports", row._id, {
      progress: { status: "done", finishedAt: Date.now(), assetId, validation },
    });
    await dropOldFiles(ctx, project._id);
    recordJobEnd({
      kind: "export",
      row,
      userId: project.ownerId,
      end: { result: "done", validation: validation.status },
    });
    return null;
  },
});

type Validation = Extract<Doc<"exports">["progress"], { status: "done" }>["validation"];

const isFailing = ({ severity }: Infer<typeof validationIssueValidator>) =>
  severity === "fatal" || severity === "error";

async function validationOf(
  ctx: MutationCtx,
  { sha256, skipped }: Extract<Doc<"exports">["progress"], { status: "validating" }>,
): Promise<Validation> {
  if (skipped !== undefined) {
    return { status: skipped, issues: [], omittedIssues: 0 };
  }
  const result: Pick<Validation, "issues" | "omittedIssues"> | null = await ctx.runQuery(
    internal.validation.cachedResult,
    { sha256 },
  );
  if (result === null) {
    return { status: "failed-to-run", issues: [], omittedIssues: 0 };
  }
  // 심각한 것부터 남기므로 잘린 문제에만 오류가 있는 일은 없다.
  const hasError = result.issues.some(isFailing);
  return { status: hasError ? "fail" : "pass", ...result };
}

/** 최근 파일만 남기고 지운다. 내보내기의 기록과 검증 결과는 남는다. */
async function dropOldFiles(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  const files = await ctx.db
    .query("assets")
    .withIndex("by_project_and_kind", (q) => q.eq("projectId", projectId).eq("kind", "export-epub"))
    .order("desc")
    .take(KEPT_FILES + EXPIRED_BATCH);
  const expired = files.slice(KEPT_FILES);
  await Promise.all(
    expired.map(async ({ _id: assetId }) => {
      const row = await ctx.db
        .query("exports")
        .withIndex("by_asset", (q) => q.eq("progress.assetId", assetId))
        .unique();
      if (row?.progress.status === "done") {
        const { assetId: _, ...withoutFile } = row.progress;
        await ctx.db.patch("exports", row._id, {
          progress: withoutFile,
        });
      }
      await ctx.db.delete("assets", assetId);
    }),
  );
  await deleteFiles(
    ctx,
    expired.map(({ fileId }) => fileId),
    { notBefore: Date.now() + FILE_DELETION_DELAY_MS },
  );
}

/** 만들 수 없는 책이거나 작업자가 끝내지 못했다. 부르지 않으면 마감에 `deadline-exceeded` 로 끝난다. */
export const fail = jobMutation({
  args: { error: exportErrorValidator },
  handler: async (ctx, { error }): Promise<null> => {
    await failJob(ctx, exportOf(ctx.job), error);
    return null;
  },
});
