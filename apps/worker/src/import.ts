// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/** 가져오기 하나를 처음부터 끝까지 한다(docs/ARCHITECTURE.md §7.2). */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  type Book,
  type BookWarning,
  EpubError,
  flattenToc,
  limitWarnings,
  OpfError,
  parseEpub,
  ZipError,
} from "@epub/epub";
import { XmlError } from "@epub/xml";
import type { FunctionArgs } from "convex/server";
import { collectGarbage } from "./collectGarbage.js";
import { type StoreAssetsOptions, type StoredAssets, storeAssets } from "./importedAssets.js";
import { batchesOf, type PackedChapter, pack, toStorable } from "./importedChapters.js";
import { api, codeOf, type Job, runJob } from "./job.js";
import { record } from "./log.js";
import { retrying } from "./retry.js";
import type { SanitizeSvg } from "./svgSanitizer.js";
import type { JobHandler } from "./worker.js";

const SOURCE_MS = 60_000;
const UPLOAD_MS = 30_000;
/** 마지막 하나가 22초를 더 써도 280초 안에 읽기와 올리기와 쓰기에 150초 넘게 남는다. */
const SANITIZE_MS = 100_000;
/** Convex 가 배열 하나로 받는 수. */
const MAX_ITEMS = 8192;
const COVER_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp"]);

type ImportError = FunctionArgs<typeof api.importJob.fail>["error"];

export interface ImporterOptions {
  sanitizeSvg: SanitizeSvg;
  /** 원본을 다 읽을 때까지의 제한. */
  sourceTimeoutMs?: number;
  /** 책 하나의 SVG 를 모두 정화할 때까지의 제한. */
  sanitizeBudgetMs?: number;
  /** 에셋 하나를 다 올릴 때까지의 제한. */
  uploadTimeoutMs?: number;
  /** 호출을 다시 부르기 전에 쉬는 시간의 단위. */
  retryPauseMs?: number;
}

export function createImporter({
  sanitizeSvg,
  sourceTimeoutMs = SOURCE_MS,
  sanitizeBudgetMs = SANITIZE_MS,
  uploadTimeoutMs = UPLOAD_MS,
  retryPauseMs,
}: ImporterOptions): JobHandler {
  return async (request) =>
    await runJob(request, {
      work: async (job) =>
        await importBook(retrying(job, retryPauseMs), {
          sanitizeSvg,
          sourceTimeoutMs,
          sanitizeBudgetMs,
          uploadTimeoutMs,
        }),
      fail: async (calls, error) =>
        await retrying(calls, retryPauseMs).mutation(api.importJob.fail, {
          error: importErrorOf(error),
        }),
    });
}

/** 원본을 읽지 못했거나, 등록한 뒤에 바뀌었다. */
class SourceError extends Error {
  override readonly name = "SourceError";
  readonly code: "source-changed" | "source-unreadable";

  constructor(code: SourceError["code"]) {
    super(code);
    this.code = code;
  }
}

/** 작가가 보는 실패 이유. */
function importErrorOf(error: unknown): ImportError {
  if (error instanceof SourceError || error instanceof EpubError) {
    return error.code;
  }
  if (error instanceof ZipError) {
    return `zip-${error.code}`;
  }
  if (error instanceof XmlError && error.code !== "unserializable") {
    return `xml-${error.code}`;
  }
  if (
    error instanceof OpfError &&
    (error.code === "malformed" || error.code === "remote-resource" || error.code === "unsafe-path")
  ) {
    return `opf-${error.code}`;
  }
  const code = codeOf(error);
  return code === "too-many-chapters" || code === "file-quota-exceeded" ? code : "internal-error";
}

async function importBook(
  job: Job,
  { sourceTimeoutMs, ...options }: StoreAssetsOptions & { sourceTimeoutMs: number },
): Promise<void> {
  const ms: Record<string, number> = {};
  const timed = async <Value>(step: string, work: Promise<Value>): Promise<Value> => {
    const startedAt = performance.now();
    const value = await work;
    ms[step] = Math.round(performance.now() - startedAt);
    return value;
  };

  const source = await timed("read", readSource(job, sourceTimeoutMs));
  collectGarbage();
  const { title, language, metadata, chapters, toc } = source.book;
  await job.mutation(api.importJob.createProject, {
    title,
    language,
    metadata: {
      ...metadata,
      // 백엔드가 더 줄이고 알린다.
      subjects: metadata.subjects.slice(0, MAX_ITEMS),
      contributors: metadata.contributors.slice(0, MAX_ITEMS),
    },
  });
  const files = filesOf(source.book);
  const stored = await timed("assets", storeAssets(job, files, options));
  const chapterWarnings = await timed("chapters", writeChapters(job, chapters, stored));

  const entries = flattenToc(toc ?? []);
  const isTocTooLong = entries.length > MAX_ITEMS;
  if (toc !== undefined && !isTocTooLong) {
    await job.mutation(api.importJob.writeToc, { entries });
  }
  const coverAssetId = stored.get(files.coverId ?? "");
  const { warnings, omittedWarnings } = limitWarnings(
    mergeWarnings([
      ...source.warnings,
      ...chapterWarnings,
      unshownLoss(source.book, files, stored),
    ]),
  );
  await job.mutation(api.importJob.finish, {
    chapterCount: chapters.length,
    ...(coverAssetId !== undefined && { coverAssetId }),
    warnings: [
      ...(source.book.coverId !== undefined && coverAssetId === undefined
        ? [{ code: "cover-skipped" as const, count: 1 }]
        : []),
      ...(isTocTooLong ? [{ code: "toc-too-large" as const, count: 1 }] : []),
      ...warnings.map(({ path, ...warning }) => ({ ...warning, ...(path && { path: [...path] }) })),
    ],
    omittedWarnings: omittedWarnings + source.omittedWarnings,
  });
  record({
    event: "import.measured",
    kind: "import",
    jobId: job.jobId,
    steps: ms,
    byteSize: source.byteSize,
    chapters: chapters.length,
    assets: stored.size,
  });
}

type PackedBook = Omit<Book, "chapters"> & { chapters: readonly PackedChapter[] };

/** 원본의 바이트와 본문의 객체는 돌아가면 놓는다. */
async function readSource(job: Job, timeoutMs: number) {
  const { url, etag, byteSize } = await job.action(api.importJob.getSource, {});
  const bytes = await download({ url, etag, byteSize }, job.signal, timeoutMs);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await job.mutation(api.importJob.recordHash, { sha256 });
  const { book, ...parsed } = await parseEpub(bytes);
  return { ...parsed, book: { ...book, chapters: book.chapters.map(pack) }, byteSize };
}

async function download(
  { url, etag, byteSize }: { url: string; etag: string; byteSize: number },
  jobSignal: AbortSignal,
  timeoutMs: number,
): Promise<Uint8Array> {
  const bytes = Buffer.alloc(byteSize);
  let read = 0;
  try {
    const { ok, body, headers } = await fetch(url, {
      signal: AbortSignal.any([jobSignal, AbortSignal.timeout(timeoutMs)]),
      redirect: "error",
    });
    if (ok && headers.get("etag") !== etag) {
      throw new SourceError("source-changed");
    }
    for await (const chunk of (ok && body) || []) {
      bytes.set(chunk, read);
      read += chunk.length;
    }
  } catch (error) {
    // 작업의 시간이 다 된 것은 원본의 잘못이 아니다.
    jobSignal.throwIfAborted();
    // 원인에는 서명 주소가 있을 수 있어 붙이지 않는다.
    throw error instanceof SourceError ? error : new SourceError("source-unreadable");
  }
  if (read !== byteSize) {
    throw new SourceError("source-unreadable");
  }
  return bytes;
}

type BookFiles = Pick<Book, "assets" | "coverId">;

/** 올릴 파일. 표지가 될 수 없는 형식(GIF, SVG)은 표지에서 빼고, 본문에도 나오지 않으면 올리지 않는다. */
function filesOf({ assets, coverId, chapters }: PackedBook): BookFiles {
  const cover = assets.find(({ id }) => id === coverId);
  if (cover === undefined) {
    return { assets };
  }
  if (COVER_TYPES.has(cover.mediaType)) {
    return { assets, coverId: cover.id };
  }
  const shown = imagesOf(chapters);
  return { assets: assets.filter((asset) => asset !== cover || shown.has(cover.id)) };
}

const imagesOf = (chapters: PackedBook["chapters"]): ReadonlySet<string> =>
  new Set(chapters.flatMap(({ images }) => [...images]));

/** 저장하지 못한 파일 가운데 챕터나 표지의 경고로 알리지 않는 것. */
function unshownLoss(
  { chapters }: PackedBook,
  { assets, coverId }: BookFiles,
  stored: StoredAssets,
): BookWarning {
  const shown = imagesOf(chapters);
  const lost = assets.filter(({ id }) => !(stored.has(id) || shown.has(id) || id === coverId));
  return { code: "asset-skipped", count: lost.length };
}

/** 챕터를 차례대로 쓰고, 저장하느라 잃은 것을 알린다. */
async function writeChapters(
  job: Job,
  chapters: PackedBook["chapters"],
  stored: StoredAssets,
): Promise<BookWarning[]> {
  const warnings: BookWarning[] = [];
  for (const batch of batchesOf(storableChapters(chapters, stored))) {
    // biome-ignore lint/performance/noAwaitInLoops: 함께 보내면 배포의 쓰기 속도 한도에 걸린다
    await job.mutation(api.importJob.writeChapters, {
      first: batch[0].number,
      chapters: batch.map(({ title, body }) => ({ title, doc: body.toString() })),
    });
    warnings.push(...batch.flatMap((chapter) => chapter.warnings));
  }
  return warnings;
}

function* storableChapters(chapters: PackedBook["chapters"], stored: StoredAssets) {
  for (const [number, chapter] of chapters.entries()) {
    yield toStorable(chapter, number, stored);
  }
}

/** 챕터와 코드마다 한 건으로 만든다. 읽을 때와 저장할 때 모두 이미지를 뺀 챕터가 있다. */
function mergeWarnings(warnings: readonly BookWarning[]): BookWarning[] {
  const merged = new Map<string, BookWarning>();
  for (const warning of warnings) {
    const key = `${warning.code} ${warning.chapter}`;
    const same = merged.get(key);
    merged.set(key, same ? { ...same, count: same.count + warning.count } : warning);
  }
  return [...merged.values()];
}
