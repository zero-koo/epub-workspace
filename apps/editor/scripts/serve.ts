// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터와 CI 의 Node 에서 돈다
/**
 * 빌드한 편집기를 로컬 Convex 와 함께 띄운다: node scripts/serve.ts <포트>
 *
 * 로컬 백엔드를 켜고, 거기에 붙도록 편집기를 빌드한 뒤, 결과를 Vercel 처럼 준다. 있는 파일을 먼저 주고, 없으면 루트의
 * vercel.ts 에 적은 `rewrites` 를 따른다. 헤더도 거기서 읽는다. 계정과 실제 클라우드를 쓰지 않는다. 로컬 배포의
 * `SITE_URL` 을 이 서버의 주소로 바꾼다.
 */

import { type SpawnOptions, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import process from "node:process";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { config } from "../../../vercel.ts";

const FILES = resolve(import.meta.dirname, "../../..", config.outputDirectory ?? "");
const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
};

const port = Number(process.argv[2]);
const inBackend: SpawnOptions = {
  cwd: resolve(import.meta.dirname, "../../../packages/backend"),
  // biome-ignore lint/style/noProcessEnv: 자식에게 그대로 물려준다
  env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" },
};

/** 함수를 다 올릴 때까지 기다린다. 이 프로세스와 같은 묶음이라 함께 꺼진다. */
async function startBackend(): Promise<void> {
  const convex = spawn(
    "pnpm",
    ["exec", "convex", "dev", "--codegen", "disable", "--tail-logs", "disable"],
    { ...inBackend, stdio: ["ignore", "pipe", "pipe"] },
  );
  const ready = Promise.withResolvers<void>();
  for (const output of [convex.stdout, convex.stderr]) {
    output?.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      if (chunk.includes("Convex functions ready")) {
        ready.resolve();
      }
    });
  }
  convex.on("exit", () => {
    ready.reject(new Error("로컬 Convex 가 꺼졌습니다."));
    process.exit(1);
  });
  await ready.promise;
}

function run(...args: string[]): void {
  const { status } = spawnSync("pnpm", args, { ...inBackend, stdio: "inherit" });
  if (status !== 0) {
    throw new Error(`pnpm ${args.join(" ")} 가 실패했습니다.`);
  }
}

const matches = (source: string, path: string) => new RegExp(`^${source}$`, "u").test(path);

const read = async (path: string) => {
  const file = resolve(FILES, `.${path}`);
  return file.startsWith(FILES + sep) ? await readFile(file).catch(() => null) : null;
};

async function answer(path: string) {
  const body = await read(path);
  if (body !== null) {
    return { path, body };
  }
  const rewrite = config.rewrites?.find((rule) => "source" in rule && matches(rule.source, path));
  const target = rewrite !== undefined && "destination" in rewrite ? rewrite.destination : null;
  return target === null ? null : { path: target, body: await read(target) };
}

let isReady = false;

const server = createServer((request, response) => {
  if (!isReady) {
    response.writeHead(503).end();
    return;
  }
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  void answer(decodeURIComponent(pathname)).then((found) => {
    for (const rule of config.headers ?? []) {
      if ("source" in rule && matches(rule.source, pathname)) {
        for (const { key, value } of rule.headers) {
          response.setHeader(key, value);
        }
      }
    }
    if (found === null || found.body === null) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("content-type", TYPES[extname(found.path)] ?? "application/octet-stream");
    response.end(found.body);
  });
});

// 포트부터 잡는다. 백엔드를 켠 뒤에 실패하면 백엔드가 남는다.
server.listen(port);
await once(server, "listening");
await startBackend();
run("exec", "convex", "env", "set", "SITE_URL", `http://localhost:${port}`);
run("--filter", "@epub/editor", "run", "build");
isReady = true;
