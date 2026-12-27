/**
 * 편집기에서 올리는 이미지, 표지, 폰트(docs/ARCHITECTURE.md §8).
 *
 * 파일 경로는 내부 함수끼리만 주고받는다. 밖으로는 서명한 주소와 id 만 나간다.
 */

import { type PaginationResult, paginationOptsValidator } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server.js";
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
import { type SanitizeResult, sanitizeRemotely } from "./lib/sanitizeRemotely.js";
import type { Sniffed } from "./lib/sniffImage.js";
import {
  getOwned,
  internalOwnerMutation,
  internalOwnerQuery,
  ownerAction,
  ownerMutation,
  ownerQuery,
} from "./owner.js";

const MINUTE = 60 * 1000;
export const UPLOAD_TTL_MS = 10 * MINUTE;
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
const SVG = "image/svg+xml";
/** 등록 한 번이 SVG 를 정화하는 데 쓰는 시간. 넘기면 남은 SVG 는 올린 채로 두고 다시 부르게 한다. */
const SANITIZE_BUDGET_MS = 5 * MINUTE;
/** 정화본은 XML 선언이 붙어 원본보다 조금 클 수 있다. 실제 SVG 1 085개는 많아야 39바이트 늘었다. */
const SANITIZED_ROOM = { ratio: 2, bytes: 10_000 };

export const uploadKindValidator = literals("image", "cover", "font");
type UploadKind = Infer<typeof uploadKindValidator>;

/** 종류마다 받는 형식과 크기(docs/REQUIREMENTS.md §5.4). */
export const UPLOAD_RULES: Record<
  UploadKind,
  { contentTypes: readonly Infer<typeof fileContentTypeValidator>[]; maxBytes: number }
> = {
  image: {
    contentTypes: ["image/png", "image/jpeg", "image/webp", "image/gif", SVG],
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

export function assertUploadCount(files: readonly unknown[]): void {
  if (files.length > MAX_UPLOADS) {
    throw new ConvexError({ code: "too-many-files" });
  }
}

/** `blobStore` 는 받은 순서대로 답한다. 수가 다르면 남의 답을 붙이지 않고 멈춘다. */
export function paired<Item, Answer>(items: readonly Item[], answers: readonly Answer[]) {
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
    throw new ConvexError({ code: "file-type-not-allowed" });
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
  "svg-rejected",
  "svg-sanitize-failed",
);

const unavailableValidator = literals(
  "file-not-uploaded",
  "file-not-reserved",
  "file-quota-exceeded",
  "svg-sanitizer-busy",
);

const registrationValidator = v.union(
  v.object({ assetId: v.id("assets") }),
  v.object({ error: v.union(rejectionValidator, unavailableValidator) }),
);
export type Registration = Infer<typeof registrationValidator>;

type FileHead = Infer<typeof fileHeadValidator>;

/** 파일 하나를 확인한 결과. `rejected` 만 파일을 지운다. */
const checkedValidator = v.union(
  v.object({ state: v.literal("registered"), assetId: v.id("assets") }),
  v.object({ state: v.literal("passed"), head: fileHeadValidator }),
  v.object({ state: v.literal("rejected"), error: rejectionValidator }),
  v.object({ state: v.literal("unavailable"), error: unavailableValidator }),
);
type Checked = Infer<typeof checkedValidator>;

/** 확인을 마친 파일. `settleUploads` 가 등록하거나 지운다. */
export const checkedFileValidator = v.object({
  fileId: v.id("files"),
  checked: checkedValidator,
  /** 편집기에서 올린 SVG 의 정화본. 올린 파일 대신 이것이 에셋이 된다. `head` 도 이 파일의 것이다. */
  sanitizedFileId: v.optional(v.id("files")),
});
type CheckedFile = Infer<typeof checkedFileValidator>;

const uploadedFields = { projectId: v.id("projects"), fileIds: v.array(v.id("files")) };

/**
 * 올린 파일을 확인해 에셋으로 만들고, 파일마다 에셋의 id 나 실패한 이유를 받은 순서대로 준다. 이미 등록한 파일은 만들어
 * 둔 에셋의 id 를 준다.
 *
 * SVG 는 작업자가 정화한 새 파일이 에셋이 되고, 올린 파일은 성공하든 실패하든 지운다.
 *
 * 하나가 실패해도 나머지는 등록한다. 확인에 걸린 파일은 지운다. 아직 올라오지 않았거나 차례가 오지 않은 파일은 예약을
 * 남겨 다시 부를 수 있다.
 * 하나라도 없거나 자기 것이 아닌 파일, 두 번 적은 파일이 있거나 Blob 이 답하지 않으면 아무것도 바꾸지 않고 예외를
 * 던진다.
 */
export const register = ownerAction({
  args: uploadedFields,
  returns: v.array(registrationValidator),
  handler: async (ctx, { projectId, fileIds }): Promise<Registration[]> => {
    assertDistinctFiles(fileIds);
    const uploads = await ctx.runQuery(internal.assets.uploadsToRegister, { projectId, fileIds });
    const svgs = uploads.flatMap((upload) =>
      upload.state === "reserved" && upload.file.contentType === SVG ? [upload.file] : [],
    );
    const svgIds = new Set(svgs.map(({ _id }) => _id));
    const [others, sanitized] = await Promise.all([
      checkUploads(
        ctx,
        uploads.filter(({ fileId }) => !svgIds.has(fileId)),
      ),
      sanitizeUploads(ctx, projectId, svgs),
    ]);
    const byId = new Map([...others, ...sanitized].map((file) => [file.fileId, file]));
    const files = fileIds.flatMap((fileId) => byId.get(fileId) ?? []);
    return await ctx.runMutation(internal.assets.finishRegister, { projectId, files });
  },
});

/** 올라온 SVG 를 작업자에게 맡겨 정화본을 만들고 확인한다. 원본의 주소는 작업자에게만 준다. */
async function sanitizeUploads(
  ctx: Pick<ActionCtx, "runAction" | "runMutation">,
  projectId: Id<"projects">,
  svgs: readonly Doc<"files">[],
): Promise<CheckedFile[]> {
  const { checked, sized } = await checkSizes(ctx, svgs);
  const settled = [...checked].map(([fileId, result]) => ({ fileId, checked: result }));
  if (sized.length === 0) {
    return settled;
  }
  const until = Date.now() + SANITIZE_BUDGET_MS;
  // 마지막 순서의 요청이 끝날 때까지 들어야 한다.
  const expiresAt = until + MINUTE;
  const originals = sized.map(({ file }) => file);
  const copies = await ctx.runMutation(internal.assets.reserveSanitized, {
    projectId,
    byteSizes: sized.map(({ head }) => head.byteSize),
    expiresAt,
  });
  if (copies === null) {
    const isFull = { state: "unavailable", error: "file-quota-exceeded" } as const;
    return [...settled, ...originals.map(({ _id }) => ({ fileId: _id, checked: isFull }))];
  }
  const [sourceUrls, uploadUrls] = await Promise.all([
    ctx.runAction(internal.blobStore.signGets, {
      pathnames: originals.map(({ pathname }) => pathname),
      expiresAt,
    }),
    ctx.runAction(internal.blobStore.signPuts, { puts: copies.map(({ put }) => put) }),
  ]);
  const links = paired(sourceUrls, uploadUrls).map(({ item: sourceUrl, answer: uploadUrl }) => ({
    sourceUrl,
    uploadUrl,
  }));
  const results = paired(copies, await sanitizeRemotely(links, until));
  // 작업자의 말을 믿지 않고 올라온 정화본을 다른 파일처럼 확인한다.
  const checkedCopies = await checkFiles(
    ctx,
    results.flatMap(({ item: { fileId, put }, answer }) =>
      answer === "sanitized" ? [{ ...put, _id: fileId, byteSize: put.maxBytes }] : [],
    ),
  );
  return [
    ...settled,
    ...paired(originals, results).map(({ item: { _id }, answer: { item: copy, answer } }) => ({
      fileId: _id,
      sanitizedFileId: copy.fileId,
      checked: checkSanitized(answer, checkedCopies.get(copy.fileId)),
    })),
  ];
}

function checkSanitized(result: SanitizeResult, copy: Checked | undefined): Checked {
  if (result === "busy") {
    return { state: "unavailable", error: "svg-sanitizer-busy" };
  }
  if (result === "rejected") {
    return { state: "rejected", error: "svg-rejected" };
  }
  return copy?.state === "passed" ? copy : { state: "rejected", error: "svg-sanitize-failed" };
}

/** 정화본을 둘 파일을 예약한다. 저장 한도를 넘으면 `null` 이다. 함께 올린 다른 파일은 등록할 수 있어 예외가 아니다. */
export const reserveSanitized = internalOwnerMutation({
  args: {
    projectId: v.id("projects"),
    byteSizes: v.array(v.number()),
    expiresAt: v.number(),
  },
  handler: async (ctx, { projectId, byteSizes, expiresAt }): Promise<ReservedFile[] | null> => {
    await getOwned(ctx, "projects", projectId);
    try {
      return await reserveFiles(
        ctx,
        { ownerId: ctx.owner._id, projectId, uploadExpiresAt: expiresAt },
        byteSizes.map((byteSize) => ({
          kind: "image",
          contentType: SVG,
          byteSize: Math.min(
            byteSize * SANITIZED_ROOM.ratio + SANITIZED_ROOM.bytes,
            UPLOAD_RULES.image.maxBytes,
          ),
        })),
      );
    } catch (error) {
      if (error instanceof ConvexError && error.data.code === "file-quota-exceeded") {
        return null;
      }
      throw error;
    }
  },
});

export function assertDistinctFiles(fileIds: readonly Id<"files">[]): void {
  assertUploadCount(fileIds);
  if (new Set(fileIds).size < fileIds.length) {
    throw new ConvexError({ code: "file-repeated" });
  }
}

/** 아직 등록하지 않은 파일을 Blob 에서 확인한다. */
export async function checkUploads(
  ctx: Pick<ActionCtx, "runAction">,
  uploads: readonly Upload[],
): Promise<CheckedFile[]> {
  const checked = await checkFiles(
    ctx,
    uploads.flatMap((upload) => (upload.state === "reserved" ? [upload.file] : [])),
  );
  return uploads.map((upload) => {
    const result = upload.state === "reserved" ? checked.get(upload.fileId) : upload.checked;
    if (result === undefined) {
      throw new Error("확인하지 않은 파일이 있다");
    }
    return { fileId: upload.fileId, checked: result };
  });
}

/** Blob 에서 확인할 파일. `byteSize` 는 신고한 크기다. */
type UploadedFile = Pick<Doc<"files">, "_id" | "pathname" | "byteSize"> & { contentType: string };

/** 크기를 본다. `checked` 는 여기서 걸린 파일, `sized` 는 크기가 맞는 파일이다. */
async function checkSizes<File extends UploadedFile>(
  ctx: Pick<ActionCtx, "runAction">,
  files: readonly File[],
): Promise<{ checked: Map<Id<"files">, Checked>; sized: { file: File; head: FileHead }[] }> {
  const checked = new Map<Id<"files">, Checked>();
  const sized: { file: File; head: FileHead }[] = [];
  const heads = await ctx.runAction(internal.blobStore.heads, {
    pathnames: files.map(({ pathname }) => pathname),
  });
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
  return { checked, sized };
}

/** 크기를 먼저 보고, 크기가 맞는 파일만 앞부분을 읽는다. */
async function checkFiles(
  ctx: Pick<ActionCtx, "runAction">,
  files: readonly UploadedFile[],
): Promise<Map<Id<"files">, Checked>> {
  const { checked, sized } = await checkSizes(ctx, files);
  const sniffs = await ctx.runAction(internal.blobStore.sniff, {
    pathnames: sized.map(({ file }) => file.pathname),
  });
  for (const { item, answer } of paired(sized, sniffs)) {
    checked.set(item.file._id, checkContent(item, answer));
  }
  return checked;
}

function checkContent(
  { file, head }: { file: UploadedFile; head: FileHead },
  answer: { sniffed: Sniffed | null } | null,
): Checked {
  if (answer === null) {
    return { state: "unavailable", error: "file-not-uploaded" };
  }
  const { sniffed } = answer;
  if (sniffed?.contentType !== file.contentType) {
    return { state: "rejected", error: "file-type-mismatch" };
  }
  if ("pixels" in sniffed) {
    if (sniffed.pixels === null) {
      return { state: "rejected", error: "image-size-unknown" };
    }
    if (sniffed.pixels > MAX_PIXELS) {
      return { state: "rejected", error: "image-too-many-pixels" };
    }
  }
  return { state: "passed", head };
}

export type Upload = { fileId: Id<"files"> } & (
  | { state: "reserved"; file: Doc<"files"> }
  | { state: "settled"; checked: Extract<Checked, { state: "registered" | "unavailable" }> }
);

/** 부른 쪽이 닿을 수 있는 파일만 준다. 아니면 `not-found` 다. */
type GetFile = (fileId: Id<"files">) => Promise<Doc<"files">>;

/** 프로젝트에 닿을 수 있는지는 부르는 쪽이 먼저 확인한다. */
export async function getUpload(
  ctx: Pick<QueryCtx, "db">,
  { projectId, fileId }: { projectId: Id<"projects">; fileId: Id<"files"> },
  getFile: GetFile,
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
  const file = await getFile(fileId);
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
      fileIds.map(
        async (fileId) =>
          await getUpload(
            ctx,
            { projectId, fileId },
            async (id) => await getOwned(ctx, "files", id),
          ),
      ),
    );
  },
});

export const finishRegister = internalOwnerMutation({
  args: {
    projectId: v.id("projects"),
    files: v.array(checkedFileValidator),
  },
  handler: async (ctx, { projectId, files }): Promise<Registration[]> => {
    await getOwned(ctx, "projects", projectId);
    return await settleUploads(
      ctx,
      { projectId, files },
      async (id) => await getOwned(ctx, "files", id),
    );
  },
});

/** 확인을 마친 파일을 한 번에 등록하고 걸린 파일을 지운다. `ownerUsage` 를 파일 수와 상관없이 한 번만 고친다. */
export async function settleUploads(
  ctx: MutationCtx,
  { projectId, files }: { projectId: Id<"projects">; files: readonly CheckedFile[] },
  getFile: GetFile,
): Promise<Registration[]> {
  const decisions = await Promise.all(
    files.map(async (checked) =>
      decide(await getUpload(ctx, { projectId, fileId: checked.fileId }, getFile), checked),
    ),
  );
  await registerFiles(
    ctx,
    decisions.flatMap((decision) =>
      decision.next === "register" ? [{ fileId: decision.storedId, head: decision.head }] : [],
    ),
  );
  await deleteFiles(
    ctx,
    decisions.flatMap(({ discarded }) => discarded),
  );
  // 내보낸 책에 폰트 파일이 들어간다. 이미지와 표지는 본문이나 프로젝트를 저장할 때 오른다.
  if (decisions.some((decision) => decision.next === "register" && decision.file.kind === "font")) {
    await bumpProjectVersion(ctx, projectId);
  }
  return await Promise.all(
    decisions.map(async (decision): Promise<Registration> => {
      if (decision.next === "answer") {
        return decision.answer;
      }
      const { _id: uploadFileId, kind, contentType } = decision.file;
      const assetId = await ctx.db.insert("assets", {
        projectId,
        kind,
        fileId: decision.storedId,
        uploadFileId,
        contentType,
        // 폰트는 참조를 세지 않는다. 작가가 지울 때까지 남는다.
        ...(kind !== "font" && { orphanedAt: Date.now() }),
      });
      return { assetId };
    }),
  );
}

/** `discarded` 는 어느 쪽이든 함께 지울 파일이다. */
type Decision = { discarded: Id<"files">[] } & (
  | { next: "register"; file: Doc<"files">; storedId: Id<"files">; head: FileHead }
  | { next: "answer"; answer: Registration }
);

/** 확인하는 사이에 같은 파일의 다른 등록이나 정리가 먼저 끝났을 수 있어 지금 상태를 함께 본다. */
function decide(upload: Upload, { checked, sanitizedFileId }: CheckedFile): Decision {
  const { fileId } = upload;
  const copies = sanitizedFileId === undefined ? [] : [sanitizedFileId];
  if (upload.state === "settled") {
    if (upload.checked.state === "registered") {
      const { assetId } = upload.checked;
      return { next: "answer", answer: { assetId }, discarded: copies };
    }
    // 겹친 등록이 먼저 지웠으면 둘 다 같은 이유를 받는다.
    const { error } = checked.state === "rejected" ? checked : upload.checked;
    return { next: "answer", answer: { error }, discarded: copies };
  }
  switch (checked.state) {
    case "passed": {
      const { file } = upload;
      const { head } = checked;
      return sanitizedFileId === undefined
        ? { next: "register", file, storedId: fileId, head, discarded: [] }
        : { next: "register", file, storedId: sanitizedFileId, head, discarded: [fileId] };
    }
    case "rejected":
      return { next: "answer", answer: { error: checked.error }, discarded: [fileId, ...copies] };
    case "unavailable":
      return { next: "answer", answer: { error: checked.error }, discarded: copies };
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

/** `orphanedAt` 이 있으면 어느 본문에도 없는 이미지다. 그때부터 30일이 지나면 정리 작업이 지운다. */
export type BodyImage = Pick<Doc<"assets">, "contentType" | "orphanedAt"> & {
  assetId: Id<"assets">;
};

/** 책의 본문 이미지를 최근에 올린 것부터 한 쪽씩 준다. 표지와 폰트는 없다. */
export const list = ownerQuery({
  args: { projectId: v.id("projects"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { projectId, paginationOpts }): Promise<PaginationResult<BodyImage>> => {
    await getOwned(ctx, "projects", projectId);
    const { page, ...rest } = await ctx.db
      .query("assets")
      .withIndex("by_project_and_kind", (q) => q.eq("projectId", projectId).eq("kind", "image"))
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...rest,
      page: page.map(({ _id: assetId, contentType, orphanedAt }) => ({
        ...{ assetId, contentType },
        ...(orphanedAt !== undefined && { orphanedAt }),
      })),
    };
  },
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
