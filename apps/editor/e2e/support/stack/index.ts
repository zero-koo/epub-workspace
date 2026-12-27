// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/** 브라우저 테스트가 쓰는 백엔드 전부. 모두 이 컴퓨터의 빈 포트에서 돌고 실제 클라우드에 닿지 않는다. */

import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { startBlobServer } from "./blobServer.js";
import { startConvexBackend } from "./convexBackend.js";
import { startWorker } from "./worker.js";

export interface Stack {
  convexUrl: string;
  adminKey: string;
  /** 브라우저가 파일을 올리고 읽는 곳. 앱의 CSP 가 허락해야 한다. */
  blobOrigin: string;
  stop: () => Promise<void>;
}

export async function startStack(): Promise<Stack> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "signed-in-")));
  // 준비하는 도중에 Ctrl+C 로 끊으면 Playwright 가 `stop` 을 부르지 못한다. 띄운 프로세스는 `childProcess.ts` 가 끈다.
  const removeDir = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", removeDir);
  const cleanups = [
    async () => {
      await rm(dir, { recursive: true, force: true });
      process.off("exit", removeDir);
    },
  ];
  const stop = async () => {
    for (const cleanUp of cleanups.toReversed()) {
      // biome-ignore lint/performance/noAwaitInLoops: 프로세스가 끝난 뒤에 폴더를 지운다
      await cleanUp();
    }
  };
  try {
    const [convexDir, workerDir] = [join(dir, "convex"), join(dir, "worker")];
    await Promise.all([mkdir(convexDir), mkdir(workerDir)]);
    const blob = await startBlobServer();
    cleanups.push(blob.stop);
    const convex = await startConvexBackend(convexDir);
    cleanups.push(convex.stop);
    const secret = randomBytes(32).toString("hex");
    const starting = startWorker(workerDir, { convexUrl: convex.url, secret });
    // 함수를 올리지 못해도 뜬 작업자를 끈다.
    cleanups.push(async () => await (await starting).stop());
    const [worker] = await Promise.all([starting, convex.pushFunctions()]);
    await convex.setEnv({
      BLOB_READ_WRITE_TOKEN: blob.token,
      WORKER_URL: worker.origin,
      WORKER_SECRET: secret,
    });
    return { convexUrl: convex.url, adminKey: convex.adminKey, blobOrigin: blob.origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
