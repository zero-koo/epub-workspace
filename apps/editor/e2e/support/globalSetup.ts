// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FullConfig } from "@playwright/test";
import { shareStack } from "./it.js";
import { startStack } from "./stack/index.js";

/** 백엔드와 편집기를 한 번 띄우고, 모든 테스트가 끝나면 끈다. */
// biome-ignore lint/style/noDefaultExport: Playwright 가 기본 내보내기를 부른다
export default async function setUp({ projects }: FullConfig): Promise<() => Promise<void>> {
  const baseUrl = projects[0]?.use.baseURL;
  if (baseUrl === undefined) {
    throw new Error("playwright.config.ts 에 baseURL 이 없다");
  }
  await installBrowsers();
  const { stop, ...address } = await startStack(new URL(baseUrl).origin);
  shareStack(address);
  return stop;
}

/** 이미 있으면 아무것도 받지 않는다. CI 의 컨테이너에는 들어 있다. */
async function installBrowsers(): Promise<void> {
  await promisify(execFile)("pnpm", ["exec", "playwright", "install", "chromium", "webkit"], {
    cwd: import.meta.dirname,
  });
}
