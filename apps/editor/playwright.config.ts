import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

/** 다른 앱이나 다른 워크트리의 테스트가 쓰는 포트면 `E2E_PORT` 로 바꾼다. */
const PORT = process.env.E2E_PORT ?? "4173";
const ORIGIN = `http://localhost:${PORT}`;
const isCi = process.env.CI !== undefined;

export default defineConfig({
  testDir: "e2e",
  // 속도는 `playwright.performance.config.ts` 로 따로 잰다.
  testIgnore: "performance.spec.ts",
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["list"]] : "list",
  use: { baseURL: ORIGIN, locale: "ko-KR", timezoneId: "Asia/Seoul", trace: "retain-on-failure" },
  // 로컬 Convex 백엔드와, 거기에 붙도록 빌드한 편집기.
  globalSetup: "./e2e/support/globalSetup.ts",
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
