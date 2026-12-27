// biome-ignore-all lint/correctness/noNodejsModules: 빌드할 때만 돈다
/**
 * 작업자를 요청을 받는 파일과 SVG 를 정화하는 스레드의 파일로 묶어 Vercel 의 Build Output API 모양으로 쓴다.
 * Vercel 의 기본 Node 빌더는 워크스페이스 패키지의 `.ts` 를 `.js` 로 바꾸면서 `exports` 는 그대로 두어, 배포한 함수가 `@epub/*` 를 찾지 못한다.
 */

import { existsSync, realpathSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { build, type Plugin } from "vite";

const APP = resolve(import.meta.dirname, "../..");
const SVG_SANITIZE = resolve(APP, "../../packages/svg-sanitize");
/** 실행할 때 옆의 파일을 `require` 로 찾아서 묶을 수 없는 패키지. `node_modules` 로 함께 싣는다. */
const UNBUNDLED = ["css-tree", "jsdom"];
const FORBIDDEN = /\/node_modules\/@vercel\/blob\/|\/packages\/backend\//u;

const FUNCTION_CONFIG = {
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

async function bundleFile(entry: string, outDir: string, fileName: string): Promise<void> {
  await build({
    root: APP,
    configFile: false,
    logLevel: "warn",
    plugins: [forbidDataAccess],
    ssr: { noExternal: true, external: UNBUNDLED },
    build: {
      ssr: entry,
      outDir,
      emptyOutDir: false,
      target: "node24",
      minify: false,
      rolldownOptions: { output: { entryFileNames: fileName, codeSplitting: false } },
    },
  });
}

interface Manifest {
  dependencies?: Record<string, string>;
  version: string;
}

/** pnpm 의 폴더에서 패키지를 찾는다. `exports` 가 막는 패키지도 있어 `require.resolve` 를 쓰지 않는다. */
function findPackage(name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) {
      return realpathSync(candidate);
    }
    if (dir === dirname(dir)) {
      throw new Error(`설치되지 않은 패키지다: ${name}`);
    }
  }
}

/** 패키지와 그것이 건너서 쓰는 것까지 `nodeModules` 한 층에 복사한다. */
async function copyPackages(names: string[], from: string, nodeModules: string): Promise<void> {
  const versions = new Map<string, string>();
  const pending = names.map((name) => ({ name, from }));
  for (const required of pending) {
    const source = findPackage(required.name, required.from);
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 패키지를 읽어야 다음에 볼 것을 안다
    const manifest = JSON.parse(await readFile(join(source, "package.json"), "utf8")) as Manifest;
    const placed = versions.get(required.name);
    if (placed === undefined) {
      versions.set(required.name, manifest.version);
      await cp(source, join(nodeModules, required.name), { recursive: true });
      pending.push(
        ...Object.keys(manifest.dependencies ?? {}).map((name) => ({ name, from: source })),
      );
    } else if (placed !== manifest.version) {
      throw new Error(`${required.name} 의 버전이 둘이라 한 층에 놓을 수 없다`);
    }
  }
}

export async function bundle({
  entry = join(APP, "src/index.ts"),
  outDir = join(APP, ".vercel/output"),
} = {}): Promise<void> {
  const functionDir = join(outDir, "functions/worker.func");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(functionDir, { recursive: true });
  await bundleFile(entry, functionDir, FUNCTION_CONFIG.handler);
  await bundleFile(join(APP, "src/svgThread.ts"), functionDir, "svgThread.mjs");
  await copyPackages(UNBUNDLED, SVG_SANITIZE, join(functionDir, "node_modules"));
  await writeFile(join(functionDir, ".vc-config.json"), JSON.stringify(FUNCTION_CONFIG));
  await writeFile(
    join(outDir, "config.json"),
    JSON.stringify({ version: 3, routes: [{ src: "/.*", dest: "/worker" }] }),
  );
}
