import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

/** 다른 앱이 쓰는 포트면 `E2E_PORT` 로 바꾼다. 로컬 Convex 의 3210 은 바뀌지 않아 두 워크트리에서 함께 돌리지는 못한다. */
const PORT = process.env.E2E_PORT ?? "4173";
const ORIGIN = `http://localhost:${PORT}`;
const isCi = process.env.CI !== undefined;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["list"]] : "list",
  use: { baseURL: ORIGIN, locale: "ko-KR", timezoneId: "Asia/Seoul", trace: "retain-on-failure" },
  webServer: {
    command: `node scripts/serve.ts ${PORT}`,
    url: ORIGIN,
    timeout: 180_000,
    stdout: "pipe",
  },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
