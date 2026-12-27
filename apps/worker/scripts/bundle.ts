// biome-ignore-all lint/correctness/noNodejsModules: 빌드할 때만 돈다
/**
 * 작업자를 파일 하나로 묶어 Vercel 의 Build Output API 모양으로 쓴다.
 * Vercel 의 기본 Node 빌더는 워크스페이스 패키지의 `.ts` 를 `.js` 로 바꾸면서 `exports` 는 그대로 두어, 배포한 함수가 `@epub/*` 를 찾지 못한다.
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build, type Plugin } from "vite";

const APP = resolve(import.meta.dirname, "..");
const FORBIDDEN = /\/node_modules\/@vercel\/blob\/|\/packages\/backend\//u;

export const FUNCTION_CONFIG = {
  runtime: "nodejs24.x",
  launcherType: "Nodejs",
  handler: "index.mjs",
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
  regions: ["sin1"],
  maxDuration: 300,
  memory: 2048,
};

/** 신뢰할 수 없는 EPUB 을 여는 코드 옆에 저장소 전체를 여는 코드를 두지 않는다(ADR-0021). */
const forbidDataAccess: Plugin = {
  name: "forbid-data-access",
  load(id) {
    if (FORBIDDEN.test(id)) {
      this.error(
        "작업자에는 @vercel/blob 과 packages/backend 의 코드를 넣을 수 없습니다(ADR-0021).",
      );
    }
  },
};

export async function bundle({
  entry = join(APP, "src/index.ts"),
  outDir = join(APP, ".vercel/output"),
} = {}): Promise<void> {
  const functionDir = join(outDir, "functions/worker.func");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(functionDir, { recursive: true });
  await build({
    root: APP,
    configFile: false,
    logLevel: "warn",
    plugins: [forbidDataAccess],
    ssr: { noExternal: true },
    build: {
      ssr: entry,
      outDir: functionDir,
      target: "node24",
      minify: false,
      rolldownOptions: {
        output: { entryFileNames: FUNCTION_CONFIG.handler, codeSplitting: false },
      },
    },
  });
  await writeFile(join(functionDir, ".vc-config.json"), JSON.stringify(FUNCTION_CONFIG));
  await writeFile(
    join(outDir, "config.json"),
    JSON.stringify({ version: 3, routes: [{ src: "/.*", dest: "/worker" }] }),
  );
}

if (import.meta.main) {
  await bundle();
}
