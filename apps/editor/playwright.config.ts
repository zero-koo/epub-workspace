import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

/** 다른 앱이나 다른 워크트리의 테스트가 쓰는 포트면 `E2E_PORT` 로 바꾼다. */
const PORT = process.env.E2E_PORT ?? "4173";
const ORIGIN = `http://localhost:${PORT}`;
const isCi = process.env.CI !== undefined;

// macOS 의 WebKit 은 켜지고 꺼질 때마다 Dock 에 아이콘이 깜빡인다. 컴퓨터에서는 달라고 할 때만 켠다.
const hasWebkit = isCi || process.env.E2E_WEBKIT === "1";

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
    ...(hasWebkit ? [{ name: "webkit", use: devices["Desktop Safari"] }] : []),
  ],
});
