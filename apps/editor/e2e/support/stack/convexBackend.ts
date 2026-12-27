// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/** 계정 없이 이 컴퓨터에서만 도는 Convex 배포. 데이터는 임시 폴더에 있고 끝나면 없어진다. */

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isolatedEnv, killOnExit, stopChild } from "./childProcess.js";
import { ensureConvexBinary } from "./convexBinary.js";
import { listenLocally } from "./listen.js";

const BACKEND = resolve(import.meta.dirname, "../../../../../packages/backend");
const FAKE_BLOB_STORE = join(import.meta.dirname, "functions/blobStore.ts");
const INSTANCE = "signed-in-tests";
const START_ATTEMPTS = 100;
const START_INTERVAL_MS = 100;

const run = promisify(execFile);

export interface ConvexBackend {
  url: string;
  /** 내부 함수와 컴포넌트의 함수까지 부르는 열쇠. 이 배포에만 듣는다. */
  adminKey: string;
  setEnv: (variables: Record<string, string>) => Promise<void>;
  pushFunctions: () => Promise<void>;
  stop: () => Promise<void>;
}

/** `dir` 은 이 배포만 쓰는 빈 폴더다. */
export async function startConvexBackend(dir: string): Promise<ConvexBackend> {
  const binary = await ensureConvexBinary();
  const instance = [
    ...["--instance-name", INSTANCE],
    ...["--instance-secret", randomBytes(32).toString("hex")],
  ];
  const { stdout } = await run(binary, ["keygen", "admin-key", ...instance]);
  const adminKey = stdout.trim();

  const [port, sitePort] = await Promise.all([freePort(), freePort()]);
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    binary,
    [
      ...["--interface", "127.0.0.1", "--port", `${port}`, "--site-proxy-port", `${sitePort}`],
      ...instance,
      "--disable-beacon",
      ...["--local-storage", join(dir, "storage")],
      join(dir, "data.sqlite3"),
    ],
    { cwd: dir, env: isolatedEnv(dir), stdio: "ignore" },
  );
  killOnExit(child);
  const stop = async () => await stopChild(child);
  try {
    await untilRunning(url, () => child.exitCode === null);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    url,
    adminKey,
    setEnv: async (variables) => await setEnv({ url, adminKey }, variables),
    pushFunctions: async () => await pushFunctions({ url, adminKey }, join(dir, "functions")),
    stop,
  };
}

/** 백엔드는 포트를 스스로 고르지 못한다. */
async function freePort(): Promise<string> {
  const { origin, stop } = await listenLocally(createServer());
  await stop();
  return new URL(origin).port;
}

async function untilRunning(url: string, isAlive: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < START_ATTEMPTS && isAlive(); attempt++) {
    // biome-ignore lint/performance/noAwaitInLoops: 뜰 때까지 되풀이해 묻는다
    const name = await fetch(`${url}/instance_name`).then(
      (response) => response.text(),
      () => null,
    );
    if (name === INSTANCE) {
      return;
    }
    await sleep(START_INTERVAL_MS);
  }
  throw new Error("로컬 Convex 백엔드가 뜨지 않았다");
}

type Deployment = Pick<ConvexBackend, "adminKey" | "url">;

/** `convex env set` 이 부르는 것과 같은 주소. */
async function setEnv({ url, adminKey }: Deployment, variables: Record<string, string>) {
  const changes = Object.entries(variables).map(([name, value]) => ({ name, value }));
  const { ok, status } = await fetch(`${url}/api/update_environment_variables`, {
    method: "POST",
    headers: { authorization: `Convex ${adminKey}`, "content-type": "application/json" },
    body: JSON.stringify({ changes }),
  });
  if (!ok) {
    throw new Error(`환경 변수를 넣지 못했다: ${status}`);
  }
}

/** 함수를 `dir` 에 옮기고 `blobStore.ts` 만 가짜 Blob 을 부르는 것으로 바꿔 올린다. */
async function pushFunctions({ url, adminKey }: Deployment, dir: string): Promise<void> {
  await mkdir(dir);
  const fake = await readFile(FAKE_BLOB_STORE, "utf8");
  await Promise.all([
    cp(join(BACKEND, "convex"), join(dir, "convex"), { recursive: true }),
    cp(join(BACKEND, "convex.json"), join(dir, "convex.json")),
    cp(join(BACKEND, "package.json"), join(dir, "package.json")),
    symlink(join(BACKEND, "node_modules"), join(dir, "node_modules")),
  ]);
  await writeFile(
    join(dir, "convex/blobStore.ts"),
    fake.replaceAll('"@epub/backend/convex/', '"./'),
  );
  // 타입은 `pnpm typecheck` 가 본다. `_generated` 는 커밋한 것을 쓴다.
  const flags = ["--typecheck", "disable", "--codegen", "disable"];
  await run(process.execPath, [join(dir, "node_modules/convex/bin/main.js"), "deploy", ...flags], {
    cwd: dir,
    env: isolatedEnv(dir, {
      CONVEX_SELF_HOSTED_URL: url,
      CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
    }),
  });
}
