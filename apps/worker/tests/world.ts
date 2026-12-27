// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 작업자를 실제 백엔드 코드(convex-test)와 메모리 Blob 에 HTTP 로 이은 것. 함수의 이름, 인자, 답의 모양이 어긋나면 여기서
 * 떨어진다.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { MutationCtx } from "@epub/backend/convex/_generated/server.js";
import { twoAuthors } from "@epub/backend/tests/fixtures.js";
import { memoryBlob } from "@epub/backend/tests/memoryBlob.js";
import { openToolchain, validateEpub } from "@epub/epub-validate";
import { type FunctionArgs, makeFunctionReference } from "convex/server";
import { ConvexError, convexToJson, type JSONValue, jsonToConvex } from "convex/values";
import { vi } from "vitest";
import { createExporter, type ExporterOptions } from "../src/export.js";
import type { JobRequest } from "../src/request.js";
import { createWorker } from "../src/worker.js";

export const CONVEX_URL = "https://backend.example";
const WORKER_URL = "https://worker.example";
const SECRET = "worker-secret";

type Options = Doc<"exports">["options"];
export const DEFAULTS: Options = { includeDrafts: false, validate: true };

/** 글 한 문단짜리 챕터. */
export const say = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

export const passed = { status: "pass", issues: [], omittedIssues: 0 };

/** 이 컴퓨터에 깐 epubcheck. Sandbox 를 여는 코드는 `packages/epub-validate` 의 테스트가 본다. */
export const validateLocally: ExporterOptions["validate"] = async (epub) => {
  const folder = await mkdtemp(join(tmpdir(), "worker-epubcheck-"));
  try {
    const path = join(folder, "book.epub");
    await writeFile(path, epub());
    return await validateEpub(await openToolchain(), path, ["-XX:TieredStopAtLevel=1"]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

export const passing: ExporterOptions["validate"] = async (epub) => {
  await buffer(epub());
  return { status: "checked", issues: [], omittedIssues: 0 };
};

export async function setUp({ validate = passing, ...others }: Partial<ExporterOptions> = {}) {
  const blob = memoryBlob();
  const { t, author } = await twoAuthors({
    "../convex/blobStore.ts": async () => blob.module,
  });
  const validator = vi.fn(validate);
  const work: Promise<void>[] = [];
  /** 백엔드가 작업자에게 보낸 것. */
  const requests: JobRequest[] = [];
  /** 테스트가 끼어드는 곳. */
  const hooks: {
    /** 답을 주면 Blob 대신 그것을 쓴다. */
    onDownload?: (signal: AbortSignal | null | undefined) => Promise<Response | undefined>;
    onUpload?: (signal: AbortSignal | null | undefined) => Promise<Response | undefined>;
    /** 작업자가 백엔드를 부르기 직전. */
    onCall?: (path: string) => Promise<void>;
    editRequest?: (job: JobRequest) => JobRequest;
  } = {};
  const called: string[] = [];

  const worker = createWorker({
    convexUrl: CONVEX_URL,
    secret: SECRET,
    sanitizeUpload: () => Promise.reject(new Error("내보내기는 부르지 않는다")),
    handlers: {
      import: () => Promise.resolve(),
      export: createExporter({ validate: validator, ...others }),
    },
    waitUntil: (promise) => work.push(promise),
  });

  const callBackend = async (kind: string, body: string) => {
    const { path, args } = JSON.parse(body) as { path: string; args: [JSONValue] };
    called.push(path);
    await hooks.onCall?.(path);
    const given = jsonToConvex(args[0]) as Record<string, never>;
    try {
      const value =
        kind === "query"
          ? await t.query(makeFunctionReference<"query">(path), given)
          : await (kind === "mutation"
              ? t.mutation(makeFunctionReference<"mutation">(path), given)
              : t.action(makeFunctionReference<"action">(path), given));
      return Response.json({ status: "success", value: convexToJson(value) });
    } catch (error) {
      const data = error instanceof ConvexError ? { errorData: convexToJson(error.data) } : {};
      const errorMessage = error instanceof Error ? error.message : "";
      return Response.json({ status: "error", errorMessage, ...data }, { status: 560 });
    }
  };
  const callBlob = async (url: string, init: RequestInit | undefined) => {
    if (init?.method === "PUT") {
      const answer = await hooks.onUpload?.(init.signal);
      if (answer !== undefined) {
        return answer;
      }
      // 서명이 형식까지 묶는다.
      if (!(init.body instanceof Blob && init.body.type === "application/epub+zip")) {
        return new Response("형식이 다르다", { status: 403 });
      }
      blob.upload(url, new Uint8Array(await new Response(init.body).arrayBuffer()));
      return new Response("{}");
    }
    return (
      (await hooks.onDownload?.(init?.signal)) ??
      new Response(blob.download(url) as Uint8Array<ArrayBuffer>)
    );
  };
  vi.stubEnv("WORKER_URL", WORKER_URL);
  vi.stubEnv("WORKER_SECRET", SECRET);
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const { href, origin, pathname } = new URL(input);
    if (origin === CONVEX_URL) {
      return await callBackend(pathname.replace("/api/", ""), String(init?.body));
    }
    if (origin === WORKER_URL) {
      const job = JSON.parse(String(init?.body)) as JobRequest;
      requests.push(job);
      const body = JSON.stringify(hooks.editRequest?.(job) ?? job);
      return await worker(new Request(href, { ...init, body }));
    }
    return await callBlob(href, init);
  });

  const projectId = await author.as.mutation(api.projects.create, { title: "책", language: "ko" });
  const addChapter = async (title: string, doc: object) => {
    const chapterId = await author.as.mutation(api.chapters.create, { projectId, title });
    await author.as.mutation(api.chapters.save, {
      ...{ chapterId, doc: JSON.stringify(doc), baseVersion: 1 },
    });
    return chapterId;
  };
  const inDb = async <Value>(edit: (ctx: MutationCtx) => Promise<Value>) => await t.run(edit);
  /** SVG 는 아직 올릴 수 없어 가져온 것처럼 행을 바로 만든다. */
  const addAsset = async (
    kind: "cover" | "font" | "image",
    contentType: string,
    bytes: Uint8Array,
  ) =>
    await inDb(async ({ db }) => {
      const type = contentType as Doc<"files">["contentType"];
      const fileId = await db.insert("files", {
        ...{ ownerId: author.id, projectId, kind, contentType: type, byteSize: bytes.length },
        ...{ pathname: "", uploadExpiresAt: 0, state: { kind: "stored", etag: "etag" } },
      });
      const pathname = `files/${fileId}`;
      await db.patch("files", fileId, { pathname });
      blob.files.set(pathname, { bytes, etag: "etag" });
      return await db.insert("assets", {
        ...{ projectId, kind, fileId, uploadFileId: fileId, contentType: type },
      });
    });
  const setToc = async (entries: Doc<"tocs">["entries"]) =>
    await inDb(async ({ db }) => {
      await db.insert("tocs", { projectId, entries });
    });

  const setDraft = async (chapterId: Id<"chapters">) => {
    await author.as.mutation(api.chapters.setDraft, { chapterId, isDraft: true });
  };
  const saveProject = async (
    fields: Omit<FunctionArgs<typeof api.projects.save>, "projectId">,
  ): Promise<void> => {
    await author.as.mutation(api.projects.save, { projectId, ...fields });
  };

  const begin = async (options = DEFAULTS) =>
    await author.as.mutation(api.exports.begin, { projectId, options });
  /** 시작한 내보내기를 작업자가 모두 끝낼 때까지 기다린다. */
  const settle = async () => {
    await sleep(5);
    await t.finishInProgressScheduledFunctions();
    await Promise.all(work);
  };
  const get = async (exportId: Id<"exports">) =>
    (await author.as.query(api.exports.get, { exportId })).progress;
  const runExport = async (options = DEFAULTS) => {
    const exportId = await begin(options);
    await settle();
    return { exportId, progress: await get(exportId) };
  };
  const download = async (exportId: Id<"exports">) =>
    blob.download(await author.as.action(api.exports.getDownloadUrl, { exportId }));
  const exportedAssets = async () =>
    await inDb(
      async ({ db }) =>
        (await db.query("assets").take(1000)).filter(({ kind }) => kind === "export-epub").length,
    );

  return {
    ...{
      inDb,
      authorId: author.id,
      blob,
      projectId,
      validator,
      requests,
      hooks,
      called,
      addChapter,
      addAsset,
    },
    ...{ setToc, setDraft, saveProject, begin, settle, get, runExport, download, exportedAssets },
  };
}

export type World = Awaited<ReturnType<typeof setUp>>;
