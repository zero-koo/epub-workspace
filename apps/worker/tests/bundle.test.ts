import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bundle } from "../scripts/lib/bundle.js";

const BACKEND = resolve(import.meta.dirname, "../../../packages/backend");

/** Vercel 이 `waitUntil` 을 넣어 두는 자리. */
const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

let dir: string;
let outDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "worker-bundle-"));
  outDir = join(dir, "output");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const readJson = async (path: string) =>
  JSON.parse(await readFile(join(outDir, path), "utf8")) as unknown;

it("모든 경로를 sin1, 300초, 2 GB, Node 24 인 함수 하나로 보낸다", async () => {
  await bundle({ outDir });
  expect(await readJson("config.json")).toEqual({
    version: 3,
    routes: [{ src: "/.*", dest: "/worker" }],
  });
  expect(await readJson("functions/worker.func/.vc-config.json")).toMatchObject({
    runtime: "nodejs24.x",
    regions: ["sin1"],
    maxDuration: 300,
    memory: 2048,
  });
});

it("묶은 파일은 node_modules 없이 혼자 떠서 받은 일을 Vercel 에 맡기고, 비밀이 없으면 뜨지 않는다", async () => {
  await bundle({ outDir });
  const { href } = pathToFileURL(join(outDir, "functions/worker.func/index.mjs"));
  vi.stubEnv("CONVEX_URL", "https://happy-animal-123.convex.cloud");
  vi.stubEnv("EPUBCHECK_SNAPSHOT_ID", "snap_1");
  vi.stubEnv("WORKER_SECRET", "");
  await expect(import(/* @vite-ignore */ `${href}?without-secret`)).rejects.toThrow(
    "WORKER_SECRET",
  );

  vi.stubEnv("WORKER_SECRET", "worker-secret");
  const { default: worker } = (await import(/* @vite-ignore */ `${href}?with-secret`)) as {
    default: { fetch: (request: Request) => Promise<Response> };
  };
  const url = "https://worker.example/jobs/import";
  expect((await worker.fetch(new Request(url))).status).toBe(401);

  const waitUntil = vi.fn<(work: Promise<void>) => void>();
  vi.stubGlobal(REQUEST_CONTEXT, { get: () => ({ waitUntil }) });
  const accepted = await worker.fetch(
    new Request(url, {
      method: "POST",
      headers: { authorization: "Bearer worker-secret" },
      body: JSON.stringify({
        jobId: "job1",
        token: "job-token",
        deadlineAt: 1_800_000_000_000,
        convexUrl: "https://happy-animal-123.convex.cloud",
      }),
    }),
  );
  expect(accepted.status).toBe(202);
  expect(waitUntil).toHaveBeenCalledOnce();
});

it.each([
  ["@vercel/blob", createRequire(join(BACKEND, "package.json")).resolve("@vercel/blob")],
  ["백엔드의 서버 코드", join(BACKEND, "convex/log.ts")],
])("%s 를 가져오면 묶기가 실패한다", async (_, module) => {
  const entry = join(dir, "entry.ts");
  await writeFile(entry, `export * from ${JSON.stringify(module)};\n`);
  await expect(bundle({ entry, outDir })).rejects.toThrow("ADR-0021");
});
