/** 부품 모음을 여는 테스트. 운영 빌드에는 부품 모음이 없어 `--mode parts` 로 따로 빌드한 파일을 준다. */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { test as base, type Page } from "@playwright/test";

const ROOT = resolve(import.meta.dirname, "../..");
const CONFIG = "e2e/support/parts.vite.config.ts";
/** 파일은 브라우저의 요청을 가로채서 준다. 아무도 듣지 않는 주소다. */
const ORIGIN = "http://parts.localhost";
/** 부품 모음은 백엔드를 부르지 않지만, 주소가 없으면 앱이 뜨지 않는다. */
const NO_BACKEND = "http://127.0.0.1:9";

interface Fixtures {
  /** `/dev/parts` 를 연다. `view` 가 `writing` 이면 집필 화면의 틀이다. */
  openParts: (view?: "writing") => Promise<void>;
}

export const test = base.extend<Fixtures, { partsFiles: string }>({
  partsFiles: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright 는 첫 인자가 구조 분해여야 받는다
    async ({}, use, { parallelIndex, project }) => {
      // 함께 도는 워커가 서로의 파일을 지우지 않게 폴더를 나눈다.
      const outDir = join("dist", `parts-${project.name}-${parallelIndex}`);
      await promisify(execFile)(
        process.execPath,
        ["node_modules/vite/bin/vite.js", "build", "--mode", "parts", "--config", CONFIG],
        {
          cwd: ROOT,
          // biome-ignore lint/style/noProcessEnv: 자식에게 그대로 물려준다
          env: { ...process.env, PARTS_OUT_DIR: outDir, VITE_CONVEX_URL: NO_BACKEND },
        },
      );
      await use(resolve(ROOT, outDir, "client"));
    },
    { scope: "worker", timeout: 120_000 },
  ],

  openParts: async ({ page, partsFiles }, use) => {
    await serve(page, partsFiles);
    await use(async (view) => {
      await page.goto(`${ORIGIN}/dev/parts${view === undefined ? "" : `?view=${view}`}`);
    });
  },
});

async function serve(page: Page, files: string): Promise<void> {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const file = join(files, new URL(route.request().url()).pathname);
    const isAsset = file.startsWith(join(files, "assets")) && existsSync(file);
    await route.fulfill({ path: isAsset ? file : join(files, "_shell.html") });
  });
}
