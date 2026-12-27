// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { isolatedEnv, killOnExit, stopChild } from "./childProcess.js";
import type { RunningServer } from "./listen.js";

/** `dir` 은 이 작업자만 쓰는 빈 폴더다. */
export async function startWorker(
  dir: string,
  { convexUrl, secret }: { convexUrl: string; secret: string },
): Promise<RunningServer> {
  const child = fork(join(import.meta.dirname, "workerProcess.ts"), {
    cwd: dir,
    env: isolatedEnv(dir, {
      NODE_ENV: "production",
      CONVEX_URL: convexUrl,
      WORKER_SECRET: secret,
      EPUBCHECK_SNAPSHOT_ID: "none",
    }),
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  killOnExit(child);
  const answer = await Promise.race([once(child, "message"), once(child, "exit")]);
  const [origin] = answer as [unknown];
  if (typeof origin !== "string") {
    throw new Error("작업자가 뜨지 않았다");
  }
  return { origin, stop: async () => await stopChild(child) };
}
