// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/** 책의 이미지와 폰트를 올려 에셋으로 만든다(docs/ARCHITECTURE.md §7.2). */

import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Book, NonEmpty } from "@epub/epub";
import type { FunctionArgs } from "convex/server";
import { isNonEmpty } from "./importedChapters.js";
import { api, type Job, runTogether } from "./job.js";
import type { SanitizeSvg } from "./svgSanitizer.js";

/** 백엔드가 한 번에 받는 수. */
const BATCH_FILES = 50;
/** 정화한 SVG 를 쌓아 두는 양을 묶는다. */
const BATCH_BYTES = 20_000_000;
/** 하나에 2초가 넘게 걸려 하나씩 올리면 이미지 500장이 작업의 시간에 들지 않는다(docs/ARCHITECTURE.md §7.2). */
const UPLOADS_AT_ONCE = 20;
const TOO_MANY_REQUESTS = 429;
const BUSY_PAUSE_MS = 1000;

type UploadKind = FunctionArgs<typeof api.importJob.requestAssetUploads>["uploads"][number]["kind"];

interface Upload {
  /** 아카이브 안 경로. */
  path: string;
  kind: UploadKind;
  contentType: string;
  bytes: Uint8Array;
}

/** 아카이브 안 경로마다 저장된 에셋의 id. 받지 못한 것은 없다. */
export type StoredAssets = ReadonlyMap<string, Id<"assets">>;

export interface StoreAssetsOptions {
  sanitizeSvg: SanitizeSvg;
  /** 책 하나의 SVG 를 정화하는 데 쓰는 시간의 합. 다 쓰면 나머지 SVG 를 뺀다. */
  sanitizeBudgetMs: number;
  /** 하나를 다 올릴 때까지의 제한. */
  uploadTimeoutMs: number;
}

/** 하나가 거절돼도 나머지를 올린다. 올리기가 제한 시간을 넘기면 던진다. */
export async function storeAssets(
  job: Job,
  files: Pick<Book, "assets" | "coverId">,
  { sanitizeSvg, sanitizeBudgetMs, uploadTimeoutMs }: StoreAssetsOptions,
): Promise<StoredAssets> {
  const stored = new Map<string, Id<"assets">>();
  const sanitize = sanitizerWithin(sanitizeBudgetMs, job.signal, sanitizeSvg);
  const uploads = uploadsOf(files, sanitize);
  for await (const batch of batchesOf(uploads)) {
    for (const [path, assetId] of await storeBatch(job, batch, uploadTimeoutMs)) {
      stored.set(path, assetId);
    }
  }
  return stored;
}

/** 정화하지 못한 SVG 는 뺀다. */
async function* uploadsOf(
  { assets, coverId }: Pick<Book, "assets" | "coverId">,
  sanitize: Sanitize,
): AsyncGenerator<Upload> {
  for (const { id: path, mediaType: contentType, data, isUnsanitizedSvg } of assets) {
    // `parseEpub` 은 바이트를 그대로 준다. 함수로 주는 것은 내보내기뿐이다.
    const original = data as Uint8Array;
    const bytes = isUnsanitizedSvg
      ? // biome-ignore lint/performance/noAwaitInLoops: 정화는 한 번에 하나씩 한다(docs/ARCHITECTURE.md §11.1)
        await sanitize(original)
      : original;
    if (bytes !== undefined) {
      yield { path, kind: kindOf(path, contentType, coverId), contentType, bytes };
    }
  }
}

async function* batchesOf(uploads: AsyncIterable<Upload>): AsyncGenerator<NonEmpty<Upload>> {
  let batch: Upload[] = [];
  let byteSize = 0;
  for await (const upload of uploads) {
    if (
      isNonEmpty(batch) &&
      (batch.length === BATCH_FILES || byteSize + upload.bytes.length > BATCH_BYTES)
    ) {
      yield batch;
      batch = [];
      byteSize = 0;
    }
    batch.push(upload);
    byteSize += upload.bytes.length;
  }
  if (isNonEmpty(batch)) {
    yield batch;
  }
}

function kindOf(path: string, contentType: string, coverId: string | undefined): UploadKind {
  if (contentType.startsWith("font/")) {
    return "font";
  }
  return path === coverId ? "cover" : "image";
}

type Sanitize = (bytes: Uint8Array) => Promise<Uint8Array | undefined>;

/**
 * 정화하지 못했거나 `budgetMs` 를 다 썼으면 `undefined` 를 준다. 다른 작업의 SVG 뒤에서 기다린 시간도 쓴 것으로 센다. 작업의
 * 시간이 다 되면 정화가 끝나기를 기다리지 않고 던진다.
 */
function sanitizerWithin(
  budgetMs: number,
  signal: AbortSignal,
  sanitizeSvg: SanitizeSvg,
): Sanitize {
  let leftMs = budgetMs;
  return async (bytes) => {
    signal.throwIfAborted();
    if (leftMs <= 0) {
      return;
    }
    const startedAt = performance.now();
    const settled = new AbortController();
    try {
      const outcome = await Promise.race([
        sanitizeSvg(bytes, { maxWaitMs: leftMs }),
        once(signal, "abort", { signal: settled.signal }).then(() => signal.throwIfAborted()),
      ]);
      return outcome?.status === "sanitized" ? outcome.bytes : undefined;
    } finally {
      settled.abort();
      leftMs -= performance.now() - startedAt;
    }
  };
}

async function storeBatch(
  job: Job,
  batch: NonEmpty<Upload>,
  timeoutMs: number,
): Promise<[path: string, assetId: Id<"assets">][]> {
  const answers = await job.action(api.importJob.requestAssetUploads, {
    uploads: batch.map(({ kind, contentType, bytes }) => ({
      kind,
      contentType,
      byteSize: bytes.length,
    })),
  });
  const sent = batch.flatMap((upload, index) => {
    const answer = answers[index];
    return answer && !("error" in answer) ? [{ upload, ...answer }] : [];
  });
  if (sent.length === 0) {
    return [];
  }
  const waiting = sent.values();
  const uploadWaiting = async (signal: AbortSignal) => {
    for (const { upload, uploadUrl } of waiting) {
      // biome-ignore lint/performance/noAwaitInLoops: 함께 올리는 수를 묶는다
      await put(uploadUrl, upload, signal, timeoutMs);
    }
  };
  await runTogether(
    job.signal,
    Array.from({ length: UPLOADS_AT_ONCE }, () => uploadWaiting),
  );
  const registered = await job.action(api.importJob.registerAssets, {
    fileIds: sent.map(({ fileId }) => fileId),
  });
  return sent.flatMap(({ upload }, index): [string, Id<"assets">][] => {
    const answer = registered[index];
    return answer && "assetId" in answer ? [[upload.path, answer.assetId]] : [];
  });
}

/**
 * 올라갔는지는 답이 아니라 등록이 가린다. 답만 잃은 올리기를 다시 하면 거절된다. 계정의 요청 한도에 걸린 것은 이미지의
 * 잘못이 아니라서 제한 시간까지 다시 올린다.
 */
async function put(
  url: string,
  { contentType, bytes }: Upload,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<void> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const either = AbortSignal.any([signal, timeout]);
  const send = async () => {
    const { body, status } = await fetch(url, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: bytes as Uint8Array<ArrayBuffer>,
      signal: either,
      redirect: "error",
    });
    await body?.cancel();
    return status;
  };
  try {
    // biome-ignore lint/performance/noAwaitInLoops: 한도가 풀리기를 기다린다
    while ((await send()) === TOO_MANY_REQUESTS) {
      await sleep(BUSY_PAUSE_MS, undefined, { signal: either });
    }
  } catch {
    // 멈춘 Blob 을 파일마다 기다리지 않는다.
    signal.throwIfAborted();
    timeout.throwIfAborted();
  }
}
