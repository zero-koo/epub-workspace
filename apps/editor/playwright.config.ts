import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

/** 빌드한 결과를 여는 곳. 로컬 Convex 의 `SITE_URL` 과 같아야 로그인이 돌아온다. */
const ORIGIN = "http://localhost:4173";
const isCi = process.env.CI !== undefined;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: isCi ? [["github"], ["list"]] : "list",
  use: { baseURL: ORIGIN, locale: "ko-KR", timezoneId: "Asia/Seoul", trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
