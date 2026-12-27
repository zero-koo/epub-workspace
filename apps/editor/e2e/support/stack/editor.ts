// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/** 로컬 백엔드에 붙도록 빌드한 편집기. 배포하는 것과 같은 빌드와 헤더로 연다. */

import { execFile, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { BLOB_ORIGINS } from "../../../csp.js";
import { killOnExit, stopChild } from "./childProcess.js";

const EDITOR = resolve(import.meta.dirname, "../../..");
const SHELL = resolve(EDITOR, "dist/client/_shell.html");
const UPLOADS = "/api/blob/";
const START_ATTEMPTS = 100;
const START_INTERVAL_MS = 100;

export interface EditorBackend {
  convexUrl: string;
  blobOrigin: string;
}

/** `origin` 에서 연다. 끄는 함수를 준다. */
export async function startEditor(
  origin: string,
  backend: EditorBackend,
): Promise<() => Promise<void>> {
  await promisify(execFile)("pnpm", ["run", "build"], {
    cwd: EDITOR,
    // biome-ignore lint/style/noProcessEnv: 개발자가 빌드할 때와 같은 환경에서 붙을 주소만 바꾼다
    env: { ...process.env, VITE_CONVEX_URL: backend.convexUrl },
  });
  await allowFakeBlob(backend.blobOrigin);

  const { port } = new URL(origin);
  const child = spawn(process.execPath, ["scripts/serve.ts", port], {
    cwd: EDITOR,
    stdio: ["ignore", "ignore", "inherit"],
  });
  killOnExit(child);
  try {
    await untilServing(origin, backend.convexUrl, () => child.exitCode === null);
  } catch (error) {
    await stopChild(child);
    throw error;
  }
  return async () => await stopChild(child);
}

/** 앱에 테스트용 설정을 두지 않으려고, 빌드한 셸의 CSP 에서 개발용 Blob 의 출처만 가짜 Blob 으로 바꾼다. */
async function allowFakeBlob(blobOrigin: string): Promise<void> {
  let shell = await readFile(SHELL, "utf8");
  for (const [real, fake] of [
    [BLOB_ORIGINS.development, blobOrigin],
    [`https://vercel.com${UPLOADS}`, `${blobOrigin}${UPLOADS}`],
  ] as const) {
    if (!shell.includes(real)) {
      throw new Error(`빌드한 셸의 CSP 에 ${real} 이 없다`);
    }
    shell = shell.replaceAll(real, fake);
  }
  await writeFile(SHELL, shell);
}

/** 같은 포트에 남은 다른 서버를 우리 것으로 잘못 보지 않게, 이번에 붙은 백엔드의 주소까지 본다. */
async function untilServing(
  origin: string,
  convexUrl: string,
  isAlive: () => boolean,
): Promise<void> {
  for (let attempt = 0; attempt < START_ATTEMPTS && isAlive(); attempt++) {
    // biome-ignore lint/performance/noAwaitInLoops: 뜰 때까지 되풀이해 묻는다
    const shell = await fetch(origin).then(
      (response) => response.text(),
      () => "",
    );
    if (shell.includes(convexUrl)) {
      return;
    }
    await sleep(START_INTERVAL_MS);
  }
  throw new Error(
    `${origin} 에 편집기를 열지 못했다. 다른 서버가 포트를 쓰고 있으면 E2E_PORT 를 바꾼다`,
  );
}
