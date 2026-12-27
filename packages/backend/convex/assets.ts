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
import { bumpProjectVersion } from "./lib/projectRevision.js";
import type { Sniffed } from "./lib/sniffImage.js";
import {
  getOwned,
  internalOwnerMutation,
  internalOwnerQuery,
  type OwnerActionCtx,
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
/**
 * 한 번에 예약하거나 등록하는 파일 수. 주소 50개를 서명하는 데 1초쯤 걸린다(ADR-0020). 더 늘리면 10 MB 이미지로 채운
 * 묶음을 10분 안에 올릴 회선이 7 Mbps 를 넘어야 한다.
 */
const MAX_UPLOADS = 50;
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

const uploadsFields = {
  projectId: v.id("projects"),
  uploads: v.array(
    v.object({
      kind: uploadKindValidator,
      // 브라우저가 말한 형식은 무엇이든 올 수 있다. 아는 형식인지는 규칙이 본다.
      contentType: v.string(),
      byteSize: v.number(),
    }),
  ),
};

function assertUploadCount(files: readonly unknown[]): void {
  if (files.length > MAX_UPLOADS) {
    throw new ConvexError({ code: "too-many-files" });
  }
}

/** `blobStore` 는 받은 순서대로 답한다. 수가 다르면 남의 답을 붙이지 않고 멈춘다. */
function paired<Item, Answer>(items: readonly Item[], answers: readonly Answer[]) {
  if (items.length !== answers.length) {
    throw new Error("Blob 의 답이 물은 수와 다르다");
  }
  return items.map((item, index) => ({ item, answer: answers[index] as Answer }));
}

/** 파일마다 한 번 올릴 수 있는 10분 주소를 받은 순서대로 준다. 하나라도 규칙에 어긋나면 아무것도 예약하지 않는다. */
export const requestUploads = ownerAction({
  args: uploadsFields,
  returns: v.array(v.object({ fileId: v.id("files"), uploadUrl: v.string() })),
  handler: async (ctx, args): Promise<{ fileId: Id<"files">; uploadUrl: string }[]> => {
    assertUploadCount(args.uploads);
    const reserved = await ctx.runMutation(internal.assets.reserve, args);
    const uploadUrls = await ctx.runAction(internal.blobStore.signPuts, {
      puts: reserved.map(({ put }) => put),
    });
    return paired(reserved, uploadUrls).map(({ item: { fileId }, answer: uploadUrl }) => ({
      fileId,
      uploadUrl,
    }));
  },
});

export const reserve = internalOwnerMutation({
  args: uploadsFields,
  handler: async (ctx, { projectId, uploads }): Promise<ReservedFile[]> => {
    await getOwned(ctx, "projects", projectId);
    return await reserveFiles(
      ctx,
      { ownerId: ctx.owner._id, projectId, uploadExpiresAt: Date.now() + UPLOAD_TTL_MS },
      uploads.map(allowedUpload),
    );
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

const rejectionValidator = literals(
  "file-empty",
  "file-too-large",
  "file-type-mismatch",
  "image-size-unknown",
  "image-too-many-pixels",
);

const unavailableValidator = literals("file-not-uploaded", "file-not-reserved");

const registrationValidator = v.union(
  v.object({ assetId: v.id("assets") }),
  v.object({ error: v.union(rejectionValidator, unavailableValidator) }),
);
type Registration = Infer<typeof registrationValidator>;

type FileHead = Infer<typeof fileHeadValidator>;

/** 파일 하나를 확인한 결과. `rejected` 만 파일을 지운다. */
const checkedValidator = v.union(
  v.object({ state: v.literal("registered"), assetId: v.id("assets") }),
  v.object({ state: v.literal("passed"), head: fileHeadValidator }),
  v.object({ state: v.literal("rejected"), error: rejectionValidator }),
  v.object({ state: v.literal("unavailable"), error: unavailableValidator }),
);
type Checked = Infer<typeof checkedValidator>;

const uploadedFields = { projectId: v.id("projects"), fileIds: v.array(v.id("files")) };

/**
 * 올린 파일을 확인해 에셋으로 만들고, 파일마다 에셋의 id 나 실패한 이유를 받은 순서대로 준다. 이미 등록한 파일은 만들어
 * 둔 에셋의 id 를 준다.
 *
 * 하나가 실패해도 나머지는 등록한다. 확인에 걸린 파일은 지운다. 아직 올라오지 않은 파일은 예약을 남겨 다시 부를 수 있다.
 * 하나라도 없거나 자기 것이 아닌 파일, 두 번 적은 파일이 있거나 Blob 이 답하지 않으면 아무것도 바꾸지 않고 예외를
 * 던진다.
 */
export const register = ownerAction({
  args: uploadedFields,
  returns: v.array(registrationValidator),
  handler: async (ctx, { projectId, fileIds }): Promise<Registration[]> => {
    assertUploadCount(fileIds);
    if (new Set(fileIds).size < fileIds.length) {
      throw new ConvexError({ code: "file-repeated" });
    }
    const uploads = await ctx.runQuery(internal.assets.uploadsToRegister, { projectId, fileIds });
    const checked = await checkFiles(
      ctx,
      uploads.flatMap((upload) => (upload.state === "reserved" ? [upload.file] : [])),
    );
    return await ctx.runMutation(internal.assets.finishRegister, {
      projectId,
      files: uploads.map((upload) => {
        const result = upload.state === "reserved" ? checked.get(upload.fileId) : upload.checked;
        if (result === undefined) {
          throw new Error("확인하지 않은 파일이 있다");
        }
        return { fileId: upload.fileId, checked: result };
      }),
    });
  },
});

/** 크기를 먼저 보고, 크기가 맞는 파일만 앞부분을 읽는다. */
async function checkFiles(
  ctx: OwnerActionCtx,
  files: readonly Doc<"files">[],
): Promise<Map<Id<"files">, Checked>> {
  const checked = new Map<Id<"files">, Checked>();
  const heads = await ctx.runAction(internal.blobStore.heads, {
    pathnames: files.map(({ pathname }) => pathname),
  });
  const sized: { file: Doc<"files">; head: FileHead }[] = [];
  for (const { item: file, answer: head } of paired(files, heads)) {
    if (head === null) {
      checked.set(file._id, { state: "unavailable", error: "file-not-uploaded" });
    } else if (head.byteSize === 0) {
      checked.set(file._id, { state: "rejected", error: "file-empty" });
    } else if (head.byteSize > file.byteSize) {
      checked.set(file._id, { state: "rejected", error: "file-too-large" });
    } else {
      sized.push({ file, head });
    }
  }
  const sniffs = await ctx.runAction(internal.blobStore.sniff, {
    pathnames: sized.map(({ file }) => file.pathname),
  });
  for (const { item, answer } of paired(sized, sniffs)) {
    checked.set(item.file._id, checkContent(item, answer));
  }
  return checked;
}

function checkContent(
  { file, head }: { file: Doc<"files">; head: FileHead },
  answer: { sniffed: Sniffed | null } | null,
): Checked {
  if (answer === null) {
    return { state: "unavailable", error: "file-not-uploaded" };
  }
  const { sniffed } = answer;
  if (sniffed?.contentType !== file.contentType) {
    return { state: "rejected", error: "file-type-mismatch" };
  }
  if (sniffed.contentType !== "font/woff2") {
    if (sniffed.pixels === null) {
      return { state: "rejected", error: "image-size-unknown" };
    }
    if (sniffed.pixels > MAX_PIXELS) {
      return { state: "rejected", error: "image-too-many-pixels" };
    }
  }
  return { state: "passed", head };
}

type Upload = { fileId: Id<"files"> } & (
  | { state: "reserved"; file: Doc<"files"> }
  | { state: "settled"; checked: Extract<Checked, { state: "registered" | "unavailable" }> }
);

/** 프로젝트가 자기 것인지는 부르는 쪽이 먼저 확인한다. */
async function getUpload(
  ctx: OwnerQueryCtx,
  { projectId, fileId }: { projectId: Id<"projects">; fileId: Id<"files"> },
): Promise<Upload> {
  // 파일보다 에셋을 먼저 본다. 정화본을 따로 둔 SVG 는 올린 파일의 행이 없어진다.
  const asset = await ctx.db
    .query("assets")
    .withIndex("by_upload_file", (q) => q.eq("uploadFileId", fileId))
    .unique();
  if (asset?.projectId === projectId) {
    return {
      fileId,
      state: "settled",
      checked: { state: "registered", assetId: asset._id },
    };
  }
  const file = await getOwned(ctx, "files", fileId);
  // 작업자가 올리는 EPUB 도 `files` 에 있다. 편집기가 에셋으로 만들 수 있는 것은 편집기가 예약한 것뿐이다.
  if (file.projectId !== projectId || !Object.hasOwn(UPLOAD_RULES, file.kind)) {
    throw new ConvexError({ code: "not-found" });
  }
  if (file.state.kind !== "reserved") {
    return {
      fileId,
      state: "settled",
      checked: { state: "unavailable", error: "file-not-reserved" },
    };
  }
  return { fileId, state: "reserved", file };
}

export const uploadsToRegister = internalOwnerQuery({
  args: uploadedFields,
  handler: async (ctx, { projectId, fileIds }): Promise<Upload[]> => {
    await getOwned(ctx, "projects", projectId);
    return await Promise.all(
      fileIds.map(async (fileId) => await getUpload(ctx, { projectId, fileId })),
    );
  },
});

/** 확인을 마친 파일을 한 번에 등록하고 걸린 파일을 지운다. `ownerUsage` 를 파일 수와 상관없이 한 번만 고친다. */
export const finishRegister = internalOwnerMutation({
  args: {
    projectId: v.id("projects"),
    files: v.array(v.object({ fileId: v.id("files"), checked: checkedValidator })),
  },
  handler: async (ctx, { projectId, files }): Promise<Registration[]> => {
    await getOwned(ctx, "projects", projectId);
    const decisions = await Promise.all(
      files.map(async ({ fileId, checked }) =>
        decide(await getUpload(ctx, { projectId, fileId }), checked),
      ),
    );
    await registerFiles(
      ctx,
      decisions.flatMap((decision) =>
        decision.next === "register" ? [{ fileId: decision.file._id, head: decision.head }] : [],
      ),
    );
    await deleteFiles(
      ctx,
      decisions.flatMap((decision) => (decision.next === "discard" ? [decision.fileId] : [])),
    );
    // 내보낸 책에 폰트 파일이 들어간다. 이미지와 표지는 본문이나 프로젝트를 저장할 때 오른다.
    if (
      decisions.some((decision) => decision.next === "register" && decision.file.kind === "font")
    ) {
      await bumpProjectVersion(ctx, projectId);
    }
    return await Promise.all(
      decisions.map(async (decision): Promise<Registration> => {
        if (decision.next !== "register") {
          return decision.answer;
        }
        const { _id: fileId, kind, contentType } = decision.file;
        const assetId = await ctx.db.insert("assets", {
          projectId,
          kind,
          fileId,
          uploadFileId: fileId,
          contentType,
          // 폰트는 참조를 세지 않는다. 작가가 지울 때까지 남는다.
          ...(kind !== "font" && { orphanedAt: Date.now() }),
        });
        return { assetId };
      }),
    );
  },
});

type Decision =
  | { next: "register"; file: Doc<"files">; head: FileHead }
  | { next: "discard"; fileId: Id<"files">; answer: Registration }
  | { next: "nothing"; answer: Registration };

/** 확인하는 사이에 같은 파일의 다른 등록이나 정리가 먼저 끝났을 수 있어 지금 상태를 함께 본다. */
function decide(upload: Upload, checked: Checked): Decision {
  if (upload.state === "settled") {
    if (upload.checked.state === "registered") {
      return { next: "nothing", answer: { assetId: upload.checked.assetId } };
    }
    // 겹친 등록이 먼저 지웠으면 둘 다 같은 이유를 받는다.
    const { error } = checked.state === "rejected" ? checked : upload.checked;
    return { next: "nothing", answer: { error } };
  }
  switch (checked.state) {
    case "passed":
      return { next: "register", file: upload.file, head: checked.head };
    case "rejected":
      return { next: "discard", fileId: upload.fileId, answer: { error: checked.error } };
    case "unavailable":
      return { next: "nothing", answer: { error: checked.error } };
    default:
      throw new Error("등록한 파일이 예약으로 돌아갔다");
  }
}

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
    const { kind, fileId, projectId } = await getOwned(ctx, "assets", assetId);
    if (kind !== "font") {
      throw new ConvexError({ code: "not-a-font" });
    }
    await ctx.db.delete("assets", assetId);
    await deleteFiles(ctx, [fileId], { notBefore: Date.now() + FONT_DELETION_DELAY_MS });
    await bumpProjectVersion(ctx, projectId);
    return null;
  },
});
