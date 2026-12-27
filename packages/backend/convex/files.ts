/**
 * Blob 파일 하나의 수명(docs/ARCHITECTURE.md §5.3, ADR-0020). `files` 와 `ownerUsage` 를 고치는 곳은 여기 하나다.
 *
 * 부르는 쪽의 mutation 안에서 도는 도우미다. 에셋을 만드는 일과 파일을 등록하는 일이 한 트랜잭션이어야 하기 때문이다.
 * 여러 개를 한 번에 받는다. 하나씩 `Promise.all` 로 부르면 사용량을 서로 덮어쓴다.
 */

import { ConvexError, type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { recordJobEnd } from "./lib/jobEnd.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 작가 한 명의 총 파일 저장 한도(docs/REQUIREMENTS.md §7.1). */
export const FILE_QUOTA_BYTES = 5_000_000_000;

/** 올리기 주소가 확실히 죽은 뒤에 지우려고 두는 여유. 만료 뒤에 끝나는 올리기는 Blob 이 거절한다(ADR-0020 9번). */
export const UPLOAD_GRACE_MS = HOUR;

/** 정리 작업이 한 번에 다루는 파일 수. `blobStore` 의 한도와 같다. */
export const FILE_BATCH = 100;

const DELETION_LEASE_MS = 10 * MINUTE;
const FIRST_RETRY_MS = MINUTE;
const LAST_RETRY_MS = DAY;

export const fileContentTypeValidator = literals(
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "font/woff2",
  "application/epub+zip",
);

const EXTENSIONS: Record<Infer<typeof fileContentTypeValidator>, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "font/woff2": "woff2",
  "application/epub+zip": "epub",
};

/** 올리기 주소 하나가 허락하는 것. `blobStore.signPuts` 에 그대로 넘긴다. */
export const filePutValidator = v.object({
  pathname: v.string(),
  contentType: fileContentTypeValidator,
  maxBytes: v.number(),
  expiresAt: v.number(),
});

/** Blob 이 답한 파일의 크기와 ETag. `blobStore.heads` 가 준 값만 쓴다. */
export const fileHeadValidator = v.object({ byteSize: v.number(), etag: v.string() });

export interface FileUpload {
  kind: Doc<"files">["kind"];
  contentType: Infer<typeof fileContentTypeValidator>;
  /** 올리는 쪽이 신고한 크기. 이보다 큰 파일은 등록되지 않는다. */
  byteSize: number;
}

export interface ReservedFile {
  fileId: Id<"files">;
  put: Infer<typeof filePutValidator>;
}

/** 올리기 주소를 내주기 전에 행을 만든다. 하나라도 한도를 넘으면 모두 거절한다. */
export async function reserveFiles(
  ctx: MutationCtx,
  target: { ownerId: Id<"users">; projectId?: Id<"projects">; uploadExpiresAt: number },
  uploads: readonly FileUpload[],
): Promise<ReservedFile[]> {
  if (!uploads.every(({ byteSize }) => Number.isSafeInteger(byteSize) && byteSize > 0)) {
    throw new ConvexError({ code: "invalid-file-size" });
  }
  const declared = uploads.reduce((total, { byteSize }) => total + byteSize, 0);
  await addUsage(ctx, target.ownerId, declared);

  return await Promise.all(
    uploads.map(async ({ kind, contentType, byteSize }) => {
      const fileId = await ctx.db.insert("files", {
        ...target,
        kind,
        contentType,
        byteSize,
        // 경로에 행의 id 가 들어가므로 바로 아래에서 채운다.
        pathname: "",
        state: { kind: "reserved" },
      });
      const pathname = `files/${fileId}.${EXTENSIONS[contentType]}`;
      await ctx.db.patch("files", fileId, { pathname });
      const put = {
        pathname,
        contentType,
        maxBytes: byteSize,
        expiresAt: target.uploadExpiresAt,
      };
      return { fileId, put };
    }),
  );
}

/** 아직 올라오지 않은 파일의 올리기 주소를 새 만료 시각으로 다시 내준다. */
export async function renewUpload(
  ctx: MutationCtx,
  { _id, pathname, contentType, byteSize }: Doc<"files">,
  uploadExpiresAt: number,
): Promise<ReservedFile["put"]> {
  await ctx.db.patch("files", _id, { uploadExpiresAt });
  return {
    pathname,
    contentType: contentType as FileUpload["contentType"],
    maxBytes: byteSize,
    expiresAt: uploadExpiresAt,
  };
}

/** 가져온 원본을 방금 만든 프로젝트의 파일로 적는다. `sha256` 은 작업자가 읽은 바이트로 계산한 값이다. */
export async function attachSource(
  ctx: MutationCtx,
  fileId: Id<"files">,
  source: { projectId: Id<"projects">; sha256: string },
): Promise<void> {
  await ctx.db.patch("files", fileId, source);
}

/**
 * 올라온 파일을 `stored` 로 바꾼다. 하나라도 등록할 수 없으면 예외를 던져 부른 mutation 을 모두 되돌린다.
 *
 * 정리가 먼저 돌아 `reserved` 가 아니면 `file-not-reserved`, 신고한 크기보다 크면 `file-too-large`, 같은 파일이
 * 두 번 있으면 `file-repeated` 다.
 */
export async function registerFiles(
  ctx: MutationCtx,
  uploaded: readonly {
    fileId: Id<"files">;
    head: Infer<typeof fileHeadValidator>;
    sha256?: string;
  }[],
): Promise<void> {
  // 되풀이된 id 는 아래에서 모두 `reserved` 로 보여 사용량을 여러 번 돌려받는다.
  if (new Set(uploaded.map(({ fileId }) => fileId)).size < uploaded.length) {
    throw new ConvexError({ code: "file-repeated" });
  }
  const shrunk = await Promise.all(
    uploaded.map(async ({ fileId, head: { byteSize, etag }, sha256 }) => {
      const file = await ctx.db.get("files", fileId);
      if (file?.state.kind !== "reserved") {
        throw new ConvexError({ code: "file-not-reserved" });
      }
      if (byteSize > file.byteSize) {
        throw new ConvexError({ code: "file-too-large" });
      }
      await ctx.db.patch("files", fileId, {
        byteSize,
        state: { kind: "stored", etag },
        ...(sha256 !== undefined && { sha256 }),
      });
      return { ownerId: file.ownerId, byteSize: file.byteSize - byteSize };
    }),
  );
  await releaseUsage(ctx, shrunk);
}

/**
 * 파일을 지우기로 한다. `deleting` 으로 가는 길은 이것 하나다. 이미 지우고 있거나 없는 파일은 지나간다.
 *
 * 파일을 가리키던 에셋은 부르는 쪽이 같은 mutation 에서 지운다. `notBefore` 는 누가 아직 읽고 있을 때 준다.
 */
export async function deleteFiles(
  ctx: MutationCtx,
  fileIds: readonly Id<"files">[],
  { notBefore = 0 }: { notBefore?: number } = {},
): Promise<void> {
  const now = Date.now();
  const attempts = await Promise.all(
    fileIds.map(async (fileId) => {
      const file = await ctx.db.get("files", fileId);
      if (file === null || file.state.kind === "deleting") {
        return [];
      }
      const nextAttemptAt = Math.max(now, notBefore, file.uploadExpiresAt + UPLOAD_GRACE_MS);
      await ctx.db.patch("files", fileId, {
        state: { kind: "deleting", nextAttemptAt, attempts: 0 },
      });
      await detachImport(ctx, fileId, now);
      return [nextAttemptAt];
    }),
  );
  await scheduleDeletion(ctx, attempts.flat());
}

/** 가져오기는 지운 파일을 가리키지 않는다. 그 파일이 올라오기를 기다리고 있었으면 실패로 끝난다. */
async function detachImport(ctx: MutationCtx, fileId: Id<"files">, now: number): Promise<void> {
  const waiting = await ctx.db
    .query("imports")
    .withIndex("by_file", (q) => q.eq("fileId", fileId))
    .unique();
  if (waiting === null) {
    return;
  }
  if (waiting.progress.status !== "awaiting-upload") {
    await ctx.db.patch("imports", waiting._id, { fileId: undefined });
    return;
  }
  const error = "upload-not-finished";
  await ctx.db.patch("imports", waiting._id, {
    fileId: undefined,
    progress: { status: "failed", finishedAt: now, error },
  });
  recordJobEnd({
    kind: "import",
    row: waiting,
    userId: waiting.ownerId,
    end: { result: "failed", error },
  });
}

type DeletingFile = Doc<"files"> & {
  state: Extract<Doc<"files">["state"], { kind: "deleting" }>;
};

const isDeleting = (file: Doc<"files">): file is DeletingFile => file.state.kind === "deleting";

/** 지울 때가 된 파일을 잡는다. 잡은 쪽이 죽어도 10분 뒤에 다시 잡힌다. */
export async function claimDeletions(
  ctx: MutationCtx,
): Promise<{ fileId: Id<"files">; pathname: string }[]> {
  const now = Date.now();
  const due = await ctx.db
    .query("files")
    .withIndex("by_state_and_next_attempt_at", (q) =>
      q.eq("state.kind", "deleting").lte("state.nextAttemptAt", now),
    )
    .take(FILE_BATCH);
  return await Promise.all(
    due.filter(isDeleting).map(async ({ _id: fileId, pathname, state }) => {
      await ctx.db.patch("files", fileId, {
        state: { ...state, nextAttemptAt: now + DELETION_LEASE_MS },
      });
      return { fileId, pathname };
    }),
  );
}

/** Blob 에서 지운 파일은 행을 없애고 사용량에서 뺀다. 나머지는 다음 시도를 뒤로 미룬다. 지운 수와 미룬 것의 시도 횟수를 준다. */
export async function settleDeletions(
  ctx: MutationCtx,
  results: readonly { fileId: Id<"files">; isDeleted: boolean }[],
): Promise<{ deleted: number; failedAttempts: number[] }> {
  const now = Date.now();
  const removed: Doc<"files">[] = [];
  const retries: { attempts: number; nextAttemptAt: number }[] = [];
  await Promise.all(
    results.map(async ({ fileId, isDeleted }) => {
      const file = await ctx.db.get("files", fileId);
      if (file?.state.kind !== "deleting") {
        return;
      }
      if (isDeleted) {
        await ctx.db.delete("files", fileId);
        removed.push(file);
        return;
      }
      const attempts = file.state.attempts + 1;
      const nextAttemptAt = now + Math.min(FIRST_RETRY_MS * 2 ** (attempts - 1), LAST_RETRY_MS);
      await ctx.db.patch("files", fileId, { state: { kind: "deleting", nextAttemptAt, attempts } });
      retries.push({ attempts, nextAttemptAt });
    }),
  );
  await releaseUsage(ctx, removed);
  await scheduleDeletion(
    ctx,
    retries.map(({ nextAttemptAt }) => nextAttemptAt),
  );
  return { deleted: removed.length, failedAttempts: retries.map(({ attempts }) => attempts) };
}

/** 가장 이른 때에 지우기 작업을 부른다. 나머지와 놓친 것은 한 시간에 한 번 도는 작업이 찾는다. */
async function scheduleDeletion(ctx: MutationCtx, attempts: readonly number[]): Promise<void> {
  if (attempts.length > 0) {
    await ctx.scheduler.runAt(Math.min(...attempts), internal.cleanup.files.run, {});
  }
}

async function releaseUsage(
  ctx: MutationCtx,
  released: readonly { ownerId: Id<"users">; byteSize: number }[],
): Promise<void> {
  const byOwner = new Map<Id<"users">, number>();
  for (const { ownerId, byteSize } of released) {
    byOwner.set(ownerId, (byOwner.get(ownerId) ?? 0) + byteSize);
  }
  await Promise.all(
    [...byOwner].map(async ([ownerId, bytes]) => await addUsage(ctx, ownerId, -bytes)),
  );
}

/** 늘려서 한도를 넘으면 아무것도 쓰지 않고 거절한다. 줄이는 것은 언제나 된다. */
async function addUsage(ctx: MutationCtx, ownerId: Id<"users">, bytes: number): Promise<void> {
  const usage = await ctx.db
    .query("ownerUsage")
    .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
    .unique();
  const fileBytes = (usage?.fileBytes ?? 0) + bytes;
  if (bytes > 0 && fileBytes > FILE_QUOTA_BYTES) {
    throw new ConvexError({ code: "file-quota-exceeded" });
  }
  await (usage === null
    ? ctx.db.insert("ownerUsage", { ownerId, fileBytes })
    : ctx.db.patch("ownerUsage", usage._id, { fileBytes }));
}
