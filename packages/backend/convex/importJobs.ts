/**
 * 가져오기 작업자가 부르는 함수(docs/ARCHITECTURE.md §7.2). 적힌 순서대로 부른다.
 *
 * `jobs.claim` → `getSource` → `recordHash` → `createProject` → `requestAssetUploads`·`registerAssets` →
 * `writeChapters` → `writeToc` → `finish`. 책을 가져올 수 없으면 어느 단계에서든 `fail` 을 부른다.
 *
 * 답을 잃고 같은 인자로 다시 불러도 결과가 같다.
 */

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import {
  assertDistinctFiles,
  assertUploadCount,
  checkedFileValidator,
  checkUploads,
  getUpload,
  paired,
  type Registration,
  settleUploads,
  UPLOAD_RULES,
  UPLOAD_TTL_MS,
  type Upload,
  uploadKindValidator,
} from "./assets.js";
import { insertVersion } from "./chapters.js";
import {
  attachSource,
  deleteFiles,
  type FileUpload,
  type ReservedFile,
  reserveFiles,
} from "./files.js";
import {
  ENDED,
  getInJob,
  internalJobMutation,
  type Job,
  type JobMutationCtx,
  jobAction,
  jobMutation,
} from "./jobAccess.js";
import { failJob } from "./jobs.js";
import { setImageRefs } from "./lib/assetRefs.js";
import { fitBook, fitChapterTitle } from "./lib/bookFields.js";
import { positionOf } from "./lib/chapterOrder.js";
import { reportedErrorValidator } from "./lib/importErrors.js";
import {
  importWarning,
  locationOf,
  reportedWarningValidator,
  withWarnings,
} from "./lib/importWarnings.js";
import { runningImportsOf } from "./lib/projectLimit.js";
import { startProjectRevision } from "./lib/projectRevision.js";
import { saveToc } from "./lib/toc.js";
import { projectMetadataValidator } from "./schema.js";

const SHA256 = /^[0-9a-f]{64}$/u;
/** 목록이 한 번에 읽는 수(`chapters.list`). 넘으면 보이지 않는 챕터가 생긴다. */
const MAX_CHAPTERS = 8192;

/** `writeChapters` 한 번의 상한. 저장이 1초와 조회 4 096번 안에 끝나게 한다(docs/ARCHITECTURE.md §9.3). */
const MAX_BATCH_CHAPTERS = 100;
const MAX_BATCH_BYTES = 2_000_000;
const MAX_BATCH_IMAGES = 500;

const invalidArguments = () => new ConvexError({ code: "invalid-job-arguments" });
/** 앞 단계를 건너뛰었다. 작업자의 버그다. */
const wrongStep = () => new ConvexError({ code: "wrong-import-step" });

type ImportJob = Extract<Job, { kind: "import" }>;

/** 내보내기의 토큰으로는 부를 수 없다. */
function importOf({ job }: { job: Job }): ImportJob {
  if (job.kind !== "import") {
    throw new ConvexError({ code: "not-found" });
  }
  return job;
}

function draftOf(ctx: { job: Job }) {
  const { row, project } = importOf(ctx);
  if (project === null) {
    throw wrongStep();
  }
  return { row, projectId: project._id };
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

type Ended = typeof ENDED;

/** 원본을 읽을 주소와 등록할 때의 ETag 와 크기. 주소는 작업의 마감까지 듣는다. */
export const getSource = jobAction({
  args: {},
  handler: async (ctx): Promise<Ended | (Omit<Source, "pathname"> & { url: string })> => {
    const { deadlineAt } = importOf(ctx).row.progress;
    const step = await ctx.runMutation(internal.importJobs.findSource, ctx.credentials);
    if (step.ended) {
      return step;
    }
    const { pathname, etag, byteSize } = step.value;
    const [url] = await ctx.runAction(internal.blobStore.signGets, {
      pathnames: [pathname],
      expiresAt: deadlineAt,
    });
    if (url === undefined) {
      throw new Error("Blob 이 주소를 주지 않았다");
    }
    return { url, etag, byteSize };
  },
});

interface Source {
  pathname: string;
  etag: string;
  byteSize: number;
}

export const findSource = internalJobMutation({
  args: {},
  handler: async (ctx): Promise<Source> => {
    const { pathname, byteSize, state } = await getInJob(ctx, "files", sourceIdOf(importOf(ctx)));
    if (state.kind !== "stored") {
      throw new Error("등록하지 않은 원본");
    }
    return { pathname, byteSize, etag: state.etag };
  },
});

function sourceIdOf({ row }: ImportJob): Id<"files"> {
  if (row.fileId === undefined) {
    throw new ConvexError({ code: "not-found" });
  }
  return row.fileId;
}

/** 읽은 바이트의 sha256 을 적는다. 같은 작가가 같은 파일을 이미 가져오는 중이면 이 가져오기를 접고 「끝남」으로 답한다. */
export const recordHash = jobMutation({
  args: { sha256: v.string() },
  handler: async (ctx, { sha256 }) => {
    const job = importOf(ctx);
    if (!SHA256.test(sha256)) {
      throw invalidArguments();
    }
    const { _id: importId, ownerId } = job.row;
    const running = await runningImportsOf(ctx, ownerId);
    const first = running.find((other) => other._id !== importId && other.sha256 === sha256);
    if (first === undefined) {
      await ctx.db.patch("imports", importId, { sha256 });
      return null;
    }
    await ctx.db.patch("imports", importId, {
      sha256,
      progress: { status: "duplicate", finishedAt: Date.now(), duplicateOf: first._id },
    });
    await deleteFiles(ctx, [sourceIdOf(job)]);
    return ENDED;
  },
});

/** 책을 담을 프로젝트를 아직 보이지 않게 만든다. 상한을 넘는 값은 줄이고 경고한다. */
export const createProject = jobMutation({
  args: { title: v.string(), language: v.string(), metadata: projectMetadataValidator },
  handler: async (ctx, given) => {
    const job = importOf(ctx);
    const { row } = job;
    if (job.project !== null) {
      return null;
    }
    if (row.progress.status !== "parsing" || row.sha256 === undefined) {
      throw wrongStep();
    }
    const { book, shortened } = fitBook(given);
    const projectId = await ctx.db.insert("projects", {
      ownerId: row.ownerId,
      ...book,
      lifecycle: { state: "importing" },
    });
    await startProjectRevision(ctx, projectId);
    await attachSource(ctx, sourceIdOf(job), { projectId, sha256: row.sha256 });
    await ctx.db.patch("imports", row._id, {
      projectId,
      progress: { ...row.progress, status: "persisting" },
      ...withWarnings(
        row,
        shortened.map((location) => importWarning("book-field-shortened", { location })),
      ),
    });
    return null;
  },
});

const assetUploadsFields = {
  uploads: v.array(
    v.object({ kind: uploadKindValidator, contentType: v.string(), byteSize: v.number() }),
  ),
};
type AssetUpload = Pick<FileUpload, "byteSize"> & {
  kind: keyof typeof UPLOAD_RULES;
  contentType: string;
};
interface Rejection {
  error: "file-empty" | "file-too-large" | "file-type-not-allowed";
}
interface UploadUrl {
  fileId: Id<"files">;
  uploadUrl: string;
}

/** 파일마다 10분 올리기 주소나 받지 않는 이유를 받은 순서대로 준다. 이유를 받은 파일은 빼고 경고한다. */
export const requestAssetUploads = jobAction({
  args: assetUploadsFields,
  handler: async (ctx, { uploads }): Promise<Ended | (Rejection | UploadUrl)[]> => {
    assertUploadCount(uploads);
    const step = await ctx.runMutation(internal.importJobs.reserveAssets, {
      ...ctx.credentials,
      uploads,
    });
    if (step.ended) {
      return step;
    }
    const reserved = step.value.flatMap((answer) => ("put" in answer ? [answer] : []));
    const urls = await ctx.runAction(internal.blobStore.signPuts, {
      puts: reserved.map(({ put }) => put),
    });
    const signed = new Map(
      paired(reserved, urls).map(({ item, answer: uploadUrl }) => [
        item,
        { fileId: item.fileId, uploadUrl },
      ]),
    );
    return step.value.flatMap((answer) => ("put" in answer ? (signed.get(answer) ?? []) : answer));
  },
});

export const reserveAssets = internalJobMutation({
  args: assetUploadsFields,
  handler: async (ctx, { uploads }): Promise<(Rejection | ReservedFile)[]> => {
    const { row, projectId } = draftOf(ctx);
    const checked = uploads.map(checkUpload);
    const reserved = await reserveFiles(
      ctx,
      { ownerId: row.ownerId, projectId, uploadExpiresAt: Date.now() + UPLOAD_TTL_MS },
      checked.flatMap((upload) => ("error" in upload ? [] : [upload])),
    );
    const next = reserved.values();
    return checked.map((upload) => {
      if ("error" in upload) {
        return upload;
      }
      const { value } = next.next();
      if (value === undefined) {
        throw new Error("예약한 수가 물은 수와 다르다");
      }
      return value;
    });
  },
});

/** 편집기의 규칙에, 작업자가 정화한 본문 SVG 를 더 받는다. */
function checkUpload({ kind, contentType, byteSize }: AssetUpload): FileUpload | Rejection {
  const { contentTypes, maxBytes } = UPLOAD_RULES[kind];
  const allowed = kind === "image" ? ([...contentTypes, "image/svg+xml"] as const) : contentTypes;
  const type = allowed.find((each) => each === contentType);
  if (type === undefined) {
    return { error: "file-type-not-allowed" };
  }
  if (byteSize === 0) {
    return { error: "file-empty" };
  }
  return byteSize > maxBytes ? { error: "file-too-large" } : { kind, contentType: type, byteSize };
}

const assetFilesFields = { fileIds: v.array(v.id("files")) };

/**
 * 올린 파일의 크기와 형식을 Blob 에서 확인해 에셋으로 만든다. 파일마다 에셋의 id 나 실패한 이유를 받은 순서대로 준다.
 * `file-not-uploaded` 말고는 다시 불러도 같다.
 */
export const registerAssets = jobAction({
  args: assetFilesFields,
  handler: async (ctx, { fileIds }): Promise<Ended | Registration[]> => {
    assertDistinctFiles(fileIds);
    const { credentials } = ctx;
    const found = await ctx.runMutation(internal.importJobs.assetsToRegister, {
      ...credentials,
      fileIds,
    });
    if (found.ended) {
      return found;
    }
    const files = await checkUploads(ctx, found.value);
    const step = await ctx.runMutation(internal.importJobs.finishAssets, { ...credentials, files });
    return step.ended ? step : step.value;
  },
});

export const assetsToRegister = internalJobMutation({
  args: assetFilesFields,
  handler: async (ctx, { fileIds }): Promise<Upload[]> => {
    const { projectId } = draftOf(ctx);
    return await Promise.all(
      fileIds.map(async (fileId) => await getUpload(ctx, { projectId, fileId }, fileGetter(ctx))),
    );
  },
});

export const finishAssets = internalJobMutation({
  args: { files: v.array(checkedFileValidator) },
  handler: async (ctx, { files }): Promise<Registration[]> => {
    const { projectId } = draftOf(ctx);
    return await settleUploads(ctx, { projectId, files }, fileGetter(ctx));
  },
});

const fileGetter = (ctx: JobMutationCtx) => async (id: Id<"files">) =>
  await getInJob(ctx, "files", id);

/**
 * `first` 번째(0 부터)부터 이어지는 챕터를 쓴다. 본문의 `image.src` 는 `registerAssets` 가 준 id 여야 한다. 이미 쓴 번호는
 * 지나간다.
 *
 * 하나라도 저장할 수 없으면 아무것도 쓰지 않고, 그 챕터의 번호와 이유를 던진다.
 */
export const writeChapters = jobMutation({
  args: {
    first: v.number(),
    chapters: v.array(v.object({ title: v.string(), doc: v.string() })),
  },
  handler: async (ctx, { first, chapters }) => {
    const { row, projectId } = draftOf(ctx);
    if (!isCount(first)) {
      throw invalidArguments();
    }
    if (first + chapters.length > MAX_CHAPTERS) {
      throw new ConvexError({ code: "too-many-chapters" });
    }
    const encoder = new TextEncoder();
    const bytes = chapters.reduce((sum, { doc }) => sum + encoder.encode(doc).length, 0);
    if (chapters.length > MAX_BATCH_CHAPTERS || bytes > MAX_BATCH_BYTES) {
      throw batchTooLarge();
    }

    const shortened: Id<"chapters">[] = [];
    let images = 0;
    for (const [index, { title: given, doc }] of chapters.entries()) {
      const title = fitChapterTitle(given);
      const chapter = { projectId, title, number: first + index, doc };
      // biome-ignore lint/performance/noAwaitInLoops: 이미지 수를 더해 가다 상한을 넘으면 더 읽지 않는다
      const written = await writeChapter(ctx, chapter);
      images += written.images;
      if (images > MAX_BATCH_IMAGES) {
        throw batchTooLarge();
      }
      if (written.chapterId !== null && title !== given) {
        shortened.push(written.chapterId);
      }
    }
    if (shortened.length > 0) {
      const warnings = shortened.map((chapterId) =>
        importWarning("chapter-title-shortened", { chapterId }),
      );
      await ctx.db.patch("imports", row._id, withWarnings(row, warnings));
    }
    return null;
  },
});

const batchTooLarge = () => new ConvexError({ code: "chapter-batch-too-large" });

/** 이미 있는 번호면 쓰지 않고 `chapterId` 가 `null` 이다. */
async function writeChapter(
  ctx: JobMutationCtx,
  {
    projectId,
    title,
    number,
    doc,
  }: { projectId: Id<"projects">; title: string; number: number; doc: string },
): Promise<{ chapterId: Id<"chapters"> | null; images: number }> {
  const position = positionOf(number);
  const written = await ctx.db
    .query("chapters")
    .withIndex("by_project_and_position", (q) =>
      q.eq("projectId", projectId).eq("position", position),
    )
    .unique();
  if (written !== null) {
    return { chapterId: null, images: 0 };
  }
  const chapterId = await ctx.db.insert("chapters", { projectId, position, title, isDraft: false });
  const version = {
    projectId,
    chapterId,
    version: 1,
    source: "import",
    savedAt: Date.now(),
  } as const;
  try {
    const { images } = await insertVersion(ctx, { ...version, doc });
    return { chapterId, images };
  } catch (error) {
    if (error instanceof ConvexError) {
      // 원래 오류에는 `image.src` 가 있고, 작업자가 바꾸지 않은 `src` 는 책 안의 파일 이름이다.
      // biome-ignore lint/style/useErrorCause: ConvexError 는 cause 를 받지 않는다
      throw new ConvexError({ code: error.data.code, chapter: number });
    }
    throw error;
  }
}

/**
 * 챕터를 모두 쓴 뒤에 목차를 적는다. `entries` 는 `flattenToc` 의 결과다. 저장할 수 없는 목차면 버리고 경고한다. 그러면
 * 내보낼 때 챕터 제목으로 만든다.
 */
export const writeToc = jobMutation({
  args: {
    entries: v.array(
      v.object({ title: v.string(), depth: v.number(), chapter: v.optional(v.number()) }),
    ),
  },
  handler: async (ctx, { entries }) => {
    const { row, projectId } = draftOf(ctx);
    try {
      await saveToc(ctx, projectId, entries);
    } catch (error) {
      const code = error instanceof ConvexError && tocWarnings[error.data.code as TocError];
      if (!code) {
        throw error;
      }
      // 답을 잃고 다시 부른 것이면 이미 적었다.
      if (!row.warnings.some((warning) => warning.code === code)) {
        await ctx.db.patch("imports", row._id, withWarnings(row, [importWarning(code)]));
      }
    }
    return null;
  },
});

/** `saveToc` 가 아무것도 쓰지 않고 던지는 오류. */
const tocWarnings = { "toc-too-large": "toc-too-large", "invalid-toc": "toc-unusable" } as const;
type TocError = keyof typeof tocWarnings;

/**
 * 가져온 책을 드러낸다. 원본과 표지를 붙이고 프로젝트를 `active` 로, 가져오기를 `done` 으로 함께 바꾼다.
 *
 * `chapterCount` 는 쓴 챕터의 수다. 저장된 수와 다르면 드러내지 않는다. `coverAssetId` 는 `cover` 로 올린 에셋이다.
 */
export const finish = jobMutation({
  args: {
    chapterCount: v.number(),
    coverAssetId: v.optional(v.id("assets")),
    warnings: v.array(reportedWarningValidator),
    omittedWarnings: v.number(),
  },
  handler: async (ctx, { chapterCount, coverAssetId, warnings, omittedWarnings }) => {
    const { row, projectId } = draftOf(ctx);
    const cover = coverAssetId && (await getInJob(ctx, "assets", coverAssetId));
    if (cover && cover.kind !== "cover") {
      throw new ConvexError({ code: "invalid-cover" });
    }
    const chapters = await ctx.db
      .query("chapters")
      .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
      .take(MAX_CHAPTERS);
    if (chapters.length !== chapterCount) {
      throw wrongStep();
    }
    if (!(isCount(omittedWarnings) && warnings.every(({ count }) => isCount(count)))) {
      throw invalidArguments();
    }

    await addSourceAsset(ctx, projectId);
    if (cover) {
      await setImageRefs(ctx, { projectId, holderIds: [projectId] }, [cover]);
    }
    await ctx.db.patch("projects", projectId, {
      ...(cover && { coverAssetId: cover._id }),
      lifecycle: { state: "active" },
    });
    await ctx.db.patch("imports", row._id, {
      progress: { status: "done", finishedAt: Date.now() },
      ...withWarnings(
        row,
        warnings.map(({ code, chapter, path, count }) =>
          importWarning(code, {
            count,
            ...(chapter !== undefined && { chapterId: chapterAt(chapters, chapter) }),
            ...(path !== undefined && { location: locationOf(path) }),
          }),
        ),
        omittedWarnings,
      ),
    });
    return null;
  },
});

function chapterAt(chapters: readonly Doc<"chapters">[], number: number): Id<"chapters"> {
  const chapter = chapters[number];
  if (chapter === undefined) {
    throw invalidArguments();
  }
  return chapter._id;
}

async function addSourceAsset(ctx: JobMutationCtx, projectId: Id<"projects">): Promise<void> {
  const {
    _id: fileId,
    kind,
    contentType,
  } = await getInJob(ctx, "files", sourceIdOf(importOf(ctx)));
  await ctx.db.insert("assets", { projectId, kind, contentType, fileId, uploadFileId: fileId });
}

/** 책을 가져올 수 없을 때 부른다. 만들던 프로젝트와 원본을 지우고 이유만 남긴다. */
export const fail = jobMutation({
  args: { error: reportedErrorValidator },
  handler: async (ctx, { error }) => {
    await failJob(ctx, importOf(ctx), error);
    return null;
  },
});
