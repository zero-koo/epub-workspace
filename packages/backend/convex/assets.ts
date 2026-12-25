/**
 * 편집기에서 올리는 이미지, 표지, 폰트(docs/ARCHITECTURE.md §8).
 *
 * 파일 경로는 내부 함수끼리만 주고받는다. 밖으로는 서명한 주소와 id 만 나간다.
 */

import { ConvexError, type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import {
  deleteFiles,
  type FileUpload,
  type fileContentTypeValidator,
  fileHeadValidator,
  type ReservedFile,
  registerFiles,
  reserveFiles,
} from "./files.js";
import { sniffImage } from "./lib/sniffImage.js";
import {
  getOwned,
  internalOwnerMutation,
  internalOwnerQuery,
  type OwnerQueryCtx,
  ownerAction,
  ownerMutation,
} from "./owner.js";

const MINUTE = 60 * 1000;
const UPLOAD_TTL_MS = 10 * MINUTE;
const READ_TTL_MS = 15 * MINUTE;
/** 진행 중인 내보내기가 지운 폰트를 읽고 있을 수 있다. */
const FONT_DELETION_DELAY_MS = 60 * MINUTE;
/** `blobStore` 가 한 번에 서명하는 수와 같다. */
const MAX_URLS = 100;
const MAX_PIXELS = 50_000_000;

const uploadKindValidator = literals("image", "cover", "font");
type UploadKind = Infer<typeof uploadKindValidator>;

/** 종류마다 받는 형식과 크기(docs/REQUIREMENTS.md §5.4). */
const UPLOAD_RULES: Record<
  UploadKind,
  { contentTypes: readonly Infer<typeof fileContentTypeValidator>[]; maxBytes: number }
> = {
  image: {
    contentTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    maxBytes: 10_000_000,
  },
  cover: { contentTypes: ["image/png", "image/jpeg", "image/webp"], maxBytes: 10_000_000 },
  font: { contentTypes: ["font/woff2"], maxBytes: 2_000_000 },
};

const uploadFields = {
  projectId: v.id("projects"),
  kind: uploadKindValidator,
  // 브라우저가 말한 형식은 무엇이든 올 수 있다. 아는 형식인지는 규칙이 본다.
  contentType: v.string(),
  byteSize: v.number(),
};

const uploadedFields = { projectId: v.id("projects"), fileId: v.id("files") };

/** 파일 하나를 한 번 올릴 수 있는 10분 주소를 준다. */
export const requestUpload = ownerAction({
  args: uploadFields,
  returns: v.object({ fileId: v.id("files"), uploadUrl: v.string() }),
  handler: async (ctx, args): Promise<{ fileId: Id<"files">; uploadUrl: string }> => {
    const { fileId, put } = await ctx.runMutation(internal.assets.reserve, args);
    const [uploadUrl] = await ctx.runAction(internal.blobStore.signPuts, { puts: [put] });
    if (uploadUrl === undefined) {
      throw new Error("올리기 주소를 받지 못했다");
    }
    return { fileId, uploadUrl };
  },
});

export const reserve = internalOwnerMutation({
  args: uploadFields,
  handler: async (ctx, { projectId, ...declared }): Promise<ReservedFile> => {
    await getOwned(ctx, "projects", projectId);
    const [reserved] = await reserveFiles(
      ctx,
      { ownerId: ctx.owner._id, projectId, uploadExpiresAt: Date.now() + UPLOAD_TTL_MS },
      [allowedUpload(declared)],
    );
    if (reserved === undefined) {
      throw new Error("파일을 예약하지 못했다");
    }
    return reserved;
  },
});

function allowedUpload({
  kind,
  contentType,
  byteSize,
}: {
  kind: UploadKind;
  contentType: string;
  byteSize: number;
}): FileUpload {
  const { contentTypes, maxBytes } = UPLOAD_RULES[kind];
  const allowed = contentTypes.find((type) => type === contentType);
  if (allowed === undefined) {
    // 본문의 SVG 는 정화할 작업자가 생기면 받는다. 화면이 다른 말로 알릴 수 있게 구별한다.
    const isPlanned = kind === "image" && contentType === "image/svg+xml";
    throw new ConvexError({ code: isPlanned ? "svg-not-supported-yet" : "file-type-not-allowed" });
  }
  if (byteSize > maxBytes) {
    throw new ConvexError({ code: "file-too-large" });
  }
  return { kind, contentType: allowed, byteSize };
}

/**
 * 올린 파일을 확인하고 에셋으로 만든다. 같은 파일로 다시 부르면 만들어 둔 에셋의 id 를 준다.
 *
 * 확인에 걸린 파일은 지우고 이유를 던진다. 아직 올라오지 않았거나 Blob 이 답하지 않으면 예약을 남겨 다시 부를 수 있다.
 */
export const register = ownerAction({
  args: uploadedFields,
  returns: v.id("assets"),
  handler: async (ctx, args): Promise<Id<"assets">> => {
    const upload = await ctx.runQuery(internal.assets.uploadToRegister, args);
    if (upload.state === "registered") {
      return upload.assetId;
    }
    const { file } = upload;
    const reject = async (code: Rejection): Promise<never> => {
      await ctx.runMutation(internal.assets.discard, { fileId: file._id });
      throw new ConvexError({ code });
    };

    const [head] = await ctx.runAction(internal.blobStore.heads, { pathnames: [file.pathname] });
    if (!head) {
      throw new ConvexError({ code: "file-not-uploaded" });
    }
    if (head.byteSize === 0) {
      return await reject("file-empty");
    }
    if (head.byteSize > file.byteSize) {
      return await reject("file-too-large");
    }

    const prefix = await ctx.runAction(internal.blobStore.readPrefix, { pathname: file.pathname });
    if (prefix === null) {
      throw new ConvexError({ code: "file-not-uploaded" });
    }
    const rejection = checkContent(prefix, file.contentType);
    if (rejection !== null) {
      return await reject(rejection);
    }
    return await ctx.runMutation(internal.assets.finishRegister, { ...args, head });
  },
});

type Rejection = "file-empty" | "file-too-large" | ContentRejection;
type ContentRejection = "file-type-mismatch" | "image-size-unknown" | "image-too-many-pixels";

function checkContent(prefix: ArrayBuffer, contentType: string): ContentRejection | null {
  const sniffed = sniffImage(prefix);
  if (sniffed?.contentType !== contentType) {
    return "file-type-mismatch";
  }
  if (sniffed.contentType === "font/woff2") {
    return null;
  }
  if (sniffed.pixels === null) {
    return "image-size-unknown";
  }
  return sniffed.pixels > MAX_PIXELS ? "image-too-many-pixels" : null;
}

type Upload =
  { state: "registered"; assetId: Id<"assets"> } | { state: "reserved"; file: Doc<"files"> };

async function getUpload(
  ctx: OwnerQueryCtx,
  { projectId, fileId }: { projectId: Id<"projects">; fileId: Id<"files"> },
): Promise<Upload> {
  await getOwned(ctx, "projects", projectId);
  // 파일보다 에셋을 먼저 본다. 정화본을 따로 둔 SVG 는 올린 파일의 행이 없어진다.
  const asset = await ctx.db
    .query("assets")
    .withIndex("by_upload_file", (q) => q.eq("uploadFileId", fileId))
    .unique();
  if (asset?.projectId === projectId) {
    return { state: "registered", assetId: asset._id };
  }
  const file = await getOwned(ctx, "files", fileId);
  // 작업자가 올리는 EPUB 도 `files` 에 있다. 편집기가 에셋으로 만들 수 있는 것은 편집기가 예약한 것뿐이다.
  if (file.projectId !== projectId || !Object.hasOwn(UPLOAD_RULES, file.kind)) {
    throw new ConvexError({ code: "not-found" });
  }
  if (file.state.kind !== "reserved") {
    throw new ConvexError({ code: "file-not-reserved" });
  }
  return { state: "reserved", file };
}

export const uploadToRegister = internalOwnerQuery({
  args: uploadedFields,
  handler: async (ctx, args): Promise<Upload> => await getUpload(ctx, args),
});

export const finishRegister = internalOwnerMutation({
  args: { ...uploadedFields, head: fileHeadValidator },
  handler: async (ctx, { head, ...args }): Promise<Id<"assets">> => {
    // 확인하는 사이에 같은 파일의 다른 등록이 먼저 끝났을 수 있다.
    const upload = await getUpload(ctx, args);
    if (upload.state === "registered") {
      return upload.assetId;
    }
    const { projectId, fileId } = args;
    const { kind, contentType } = upload.file;
    await registerFiles(ctx, [{ fileId, head }]);
    return await ctx.db.insert("assets", {
      projectId,
      kind,
      fileId,
      uploadFileId: fileId,
      contentType,
      // 폰트는 참조를 세지 않는다. 작가가 지울 때까지 남는다.
      ...(kind !== "font" && { orphanedAt: Date.now() }),
    });
  },
});

/** 확인에 걸린 파일을 지운다. 겹친 등록이 먼저 지웠으면 지나가 둘 다 같은 이유를 받는다. */
export const discard = internalOwnerMutation({
  args: { fileId: v.id("files") },
  handler: async (ctx, { fileId }): Promise<void> => {
    const file = await getOwned(ctx, "files", fileId);
    if (file.state.kind === "reserved") {
      await deleteFiles(ctx, [fileId]);
    }
  },
});

/** 에셋마다 15분 동안 읽을 수 있는 주소를 받은 순서대로 준다. 하나라도 자기 것이 아니면 모두 거절한다. */
export const getUrls = ownerAction({
  args: { assetIds: v.array(v.id("assets")) },
  returns: v.array(v.string()),
  handler: async (ctx, { assetIds }): Promise<string[]> => {
    if (assetIds.length > MAX_URLS) {
      throw new ConvexError({ code: "too-many-assets" });
    }
    const pathnames = await ctx.runQuery(internal.assets.pathnamesOf, { assetIds });
    return await ctx.runAction(internal.blobStore.signGets, {
      pathnames,
      expiresAt: Date.now() + READ_TTL_MS,
    });
  },
});

export const pathnamesOf = internalOwnerQuery({
  args: { assetIds: v.array(v.id("assets")) },
  handler: async (ctx, { assetIds }): Promise<string[]> =>
    await Promise.all(
      assetIds.map(async (assetId) => {
        const { fileId } = await getOwned(ctx, "assets", assetId);
        return (await getOwned(ctx, "files", fileId)).pathname;
      }),
    ),
});

/** 폰트를 지운다. 이미지와 표지는 쓰이지 않은 지 30일이 지나면 정리 작업이 지운다. */
export const removeFont = ownerMutation({
  args: { assetId: v.id("assets") },
  returns: v.null(),
  handler: async (ctx, { assetId }): Promise<null> => {
    const { kind, fileId } = await getOwned(ctx, "assets", assetId);
    if (kind !== "font") {
      throw new ConvexError({ code: "not-a-font" });
    }
    await ctx.db.delete("assets", assetId);
    await deleteFiles(ctx, [fileId], { notBefore: Date.now() + FONT_DELETION_DELAY_MS });
    return null;
  },
});
