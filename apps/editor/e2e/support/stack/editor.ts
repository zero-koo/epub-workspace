/** 로컬 백엔드에 붙도록 빌드한 편집기. 배포하는 것과 같은 빌드와 헤더로 연다. */

import { execFile, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { BLOB_ORIGINS } from "../../../csp.js";
import { isolatedEnv, killOnExit, stopChild, untilReady } from "./childProcess.js";

const EDITOR = resolve(import.meta.dirname, "../../..");
const SHELL = resolve(EDITOR, "dist/client/_shell.html");
const UPLOADS = "/api/blob/";

export interface EditorBackend {
  convexUrl: string;
  blobOrigin: string;
}

/** `origin` 에서 연다. `dir` 은 이 편집기만 쓰는 빈 폴더다. 끄는 함수를 준다. */
export async function startEditor(
  dir: string,
  origin: string,
  backend: EditorBackend,
): Promise<() => Promise<void>> {
  // pnpm 은 홈 폴더가 바뀌면 자신을 다시 받으므로 Node 로 스크립트를 돌린다.
  await promisify(execFile)(process.execPath, ["--run", "build"], {
    cwd: EDITOR,
    env: isolatedEnv(dir, { VITE_CONVEX_URL: backend.convexUrl }),
  });
  await allowFakeBlob(backend.blobOrigin);

  const { port } = new URL(origin);
  const child = spawn(process.execPath, ["scripts/serve.ts", port], {
    cwd: EDITOR,
    env: isolatedEnv(dir),
    stdio: ["ignore", "ignore", "inherit"],
  });
  killOnExit(child);
  // 같은 포트에 남은 다른 서버를 우리 것으로 잘못 보지 않게, 이번에 붙은 백엔드의 주소까지 본다.
  if (!(await untilReady(child, origin, (shell) => shell.includes(backend.convexUrl)))) {
    await stopChild(child);
    throw new Error(
      `${origin} 에 편집기를 열지 못했다. 다른 서버가 포트를 쓰고 있으면 E2E_PORT 를 바꾼다`,
    );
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
