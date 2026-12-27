import process from "node:process";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // 기준 그림은 버전을 고정한 Playwright 컨테이너에서만 찍고 견준다. 글자의 모양이 운영체제마다 다르다.
  snapshotPathTemplate: "{testDir}/pictures/{arg}{ext}",
  projects: [
    { name: "chromium", use: { browserName: "chromium" }, testIgnore: "pictures.spec.ts" },
    { name: "webkit", use: { browserName: "webkit" }, testIgnore: "pictures.spec.ts" },
    ...(process.platform === "linux"
      ? [
          {
            name: "pictures",
            use: { browserName: "chromium" as const },
            testMatch: "pictures.spec.ts",
          },
        ]
      : []),
  ],
});
