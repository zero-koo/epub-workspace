/** 브라우저 테스트가 쓰는 것 전부. 모두 이 컴퓨터에서 돌고 실제 클라우드에 닿지 않는다. */

import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { startBlobServer } from "./blobServer.js";
import { startConvexBackend } from "./convexBackend.js";
import { startEditor } from "./editor.js";
import { startWorker } from "./worker.js";

export interface Stack {
  convexUrl: string;
  adminKey: string;
  stop: () => Promise<void>;
}

/** 편집기는 `origin` 에서, 나머지는 빈 포트에서 연다. */
export async function startStack(origin: string): Promise<Stack> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "signed-in-")));
  // 준비하는 도중에 Ctrl+C 로 끊으면 Playwright 가 `stop` 을 부르지 못한다. 띄운 프로세스는 `childProcess.ts` 가 끈다.
  const removeDir = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", removeDir);
  // Node 는 이 신호로 죽을 때 `exit` 를 내지 않아 정리가 빠진다.
  process.once("SIGTERM", () => process.exit(143));
  process.once("SIGHUP", () => process.exit(129));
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
    const [convexDir, workerDir, editorDir] = [
      join(dir, "convex"),
      join(dir, "worker"),
      join(dir, "editor"),
    ];
    await Promise.all([mkdir(convexDir), mkdir(workerDir), mkdir(editorDir)]);
    const blob = await startBlobServer();
    cleanups.push(blob.stop);
    const convex = await startConvexBackend(convexDir);
    cleanups.push(convex.stop);
    const secret = randomBytes(32).toString("hex");
    const starting = {
      worker: startWorker(workerDir, { convexUrl: convex.url, secret }),
      stopEditor: startEditor(editorDir, origin, {
        convexUrl: convex.url,
        blobOrigin: blob.origin,
      }),
    };
    cleanups.push(
      whenStarted(starting.worker.then((running) => running.stop)),
      whenStarted(starting.stopEditor),
    );
    const [worker] = await Promise.all([
      starting.worker,
      starting.stopEditor,
      convex.pushFunctions(),
    ]);
    await convex.setEnv({
      BLOB_READ_WRITE_TOKEN: blob.token,
      SITE_URL: origin,
      WORKER_URL: worker.origin,
      WORKER_SECRET: secret,
    });
    return { convexUrl: convex.url, adminKey: convex.adminKey, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** 함께 띄우던 다른 것이 실패했을 때도, 뜨기를 기다려 끈다. 뜨지 못했으면 끌 것이 없다. */
const whenStarted = (starting: Promise<() => Promise<void>>) => {
  // 거절을 바로 받아 둔다. 정리할 차례에 받으면 그 전에 Node 가 처리하지 않은 거절로 보고 죽는다.
  const started = starting.catch(() => null);
  return async () => {
    const stop = await started;
    await stop?.();
  };
};
