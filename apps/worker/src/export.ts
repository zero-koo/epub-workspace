// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/** 내보내기 하나를 처음부터 끝까지 한다(docs/ARCHITECTURE.md §10.2). */

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { BuildError, buildEpub, OpfError } from "@epub/epub";
import { SANDBOX_MS, type SandboxOutcome } from "@epub/epub-validate/sandbox";
import type { FunctionArgs } from "convex/server";
import { AssetUnavailable, readBook } from "./exportedBook.js";
import { api, codeOf, hasEnded, type Job, runJob, runTogether } from "./job.js";
import { record } from "./log.js";
import type { JobHandler } from "./worker.js";

const ASSET_MS = 30_000;
const VALIDATION_ATTEMPTS = 2;
/** 검증이 끝까지 걸려도 결과를 적고 내보내기를 끝낼 시간. */
const FINISH_MS = 20_000;

type ExportError = FunctionArgs<typeof api.exportJob.fail>["error"];
type Validate = (
  epub: () => AsyncIterable<Uint8Array>,
  signal: AbortSignal,
) => Promise<SandboxOutcome>;

export interface ExporterOptions {
  /** `SANDBOX_MS` 안에 끝나고, 신호가 중단되면 멈춰야 한다. */
  validate: Validate;
  /** 에셋 하나를 다 읽을 때까지의 제한. */
  assetTimeoutMs?: number;
}

export function createExporter({
  validate,
  assetTimeoutMs = ASSET_MS,
}: ExporterOptions): JobHandler {
  return async (request) =>
    await runJob(request, {
      work: async (job) => {
        const folder = await mkdtemp(join(tmpdir(), "export-"));
        try {
          await exportBook(job, join(folder, "book.epub"), { validate, assetTimeoutMs });
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
      },
      fail: async (calls, error) =>
        await calls.mutation(api.exportJob.fail, { error: exportErrorOf(error) }),
    });
}

class UploadRefused extends Error {
  override readonly name = "UploadRefused";
  readonly code: string;

  constructor(status: number) {
    super("Blob 이 올리기를 거절했다");
    this.code = `http-${status}`;
  }
}

/** 작가가 보는 실패 이유. */
function exportErrorOf(error: unknown): ExportError {
  if (error instanceof BuildError) {
    return error.code;
  }
  if (
    error instanceof OpfError &&
    (error.code === "missing-title" || error.code === "missing-language")
  ) {
    return error.code;
  }
  if (error instanceof AssetUnavailable) {
    return "asset-unavailable";
  }
  return codeOf(error) === "file-quota-exceeded" ? "file-quota-exceeded" : "worker-failed";
}

async function exportBook(
  job: Job,
  path: string,
  { validate, assetTimeoutMs }: Required<ExporterOptions>,
): Promise<void> {
  const ms: Record<string, number> = {};
  const timed = async <Value>(step: string, work: Promise<Value>): Promise<Value> => {
    const startedAt = performance.now();
    const value = await work;
    ms[step] = Math.round(performance.now() - startedAt);
    return value;
  };

  const { book, options } = await timed("read", readBook(job, assetTimeoutMs));
  const { sha256, byteSize } = await timed(
    "build",
    writeFile(buildEpub(book, options), path, job.signal),
  );
  // 저장 한도를 넘는 책에 검증 횟수를 쓰지 않는다.
  const { fileId, uploadUrl } = await job.action(api.exportJob.requestUpload, { byteSize });
  await runTogether(job.signal, [
    async (signal) => await timed("upload", upload(uploadUrl, path, signal)),
    async (signal) =>
      await timed("validate", validateBook(job, path, { sha256, validate, signal })),
  ]);
  await timed("finish", job.action(api.exportJob.finish, { fileId }));
  record({
    event: "export.measured",
    kind: "export",
    jobId: job.jobId,
    steps: ms,
    byteSize,
    chapters: book.chapters.length,
    assets: book.assets.length,
  });
}

async function writeFile(epub: AsyncIterable<Uint8Array>, path: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  let byteSize = 0;
  await pipeline(
    epub,
    async function* measure(chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        byteSize += chunk.length;
        yield chunk;
      }
    },
    createWriteStream(path),
    { signal },
  );
  return { sha256: hash.digest("hex"), byteSize };
}

async function upload(url: string, path: string, signal: AbortSignal): Promise<void> {
  const { ok, status, body } = await fetch(url, {
    method: "PUT",
    body: await openAsBlob(path, { type: "application/epub+zip" }),
    signal,
    redirect: "error",
  });
  await body?.cancel();
  if (!ok) {
    throw new UploadRefused(status);
  }
}

/**
 * 두 번 돌려도 epubcheck 가 답하지 않으면 결과를 보내지 않는다. 그러면 `finish` 가 `failed-to-run` 으로 적는다. 검증이
 * 잘못되었다고 다 만든 책을 잃지 않는다.
 */
async function validateBook(
  job: Job,
  path: string,
  { sha256, validate, signal }: { sha256: string; validate: Validate; signal: AbortSignal },
): Promise<void> {
  const { isNeeded } = await job.mutation(api.exportJob.startValidation, { sha256 });
  signal.throwIfAborted();
  if (!isNeeded) {
    return;
  }
  const { jobId } = job;
  for (let attempt = 1; attempt <= VALIDATION_ATTEMPTS; attempt += 1) {
    if (job.timeLeft() < SANDBOX_MS + FINISH_MS) {
      return;
    }
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 검증이 실패했을 때만 다시 돌린다
    const outcome = await validate(() => createReadStream(path), signal);
    signal.throwIfAborted();
    if (outcome.status === "checked") {
      await saveResult(job, outcome, attempt);
      return;
    }
    const { status, ...details } = outcome;
    record({ event: "validation.failed", kind: "export", jobId, attempt, status, ...details });
  }
}

async function saveResult(
  job: Job,
  { issues, omittedIssues }: Extract<SandboxOutcome, { status: "checked" }>,
  attempt: number,
): Promise<void> {
  try {
    await job.mutation(api.exportJob.saveValidation, { issues, omittedIssues });
  } catch (error) {
    if (hasEnded(error)) {
      throw error;
    }
    const { jobId } = job;
    record({ event: "validation.failed", kind: "export", jobId, attempt, status: "not-saved" });
  }
}
