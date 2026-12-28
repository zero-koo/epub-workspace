import process from "node:process";
import { defineConfig } from "@playwright/test";

// macOS 의 WebKit 은 켜지고 꺼질 때마다 Dock 에 아이콘이 깜빡인다. 컴퓨터에서는 달라고 할 때만 켠다.
const hasWebkit = process.env.CI !== undefined || process.env.E2E_WEBKIT === "1";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // 기준 그림은 버전을 고정한 Playwright 컨테이너에서만 찍고 견준다. 글자의 모양이 운영체제마다 다르다.
  snapshotPathTemplate: "{testDir}/pictures/{arg}{ext}",
  projects: [
    { name: "chromium", use: { browserName: "chromium" }, testIgnore: "pictures.spec.ts" },
    ...(hasWebkit
      ? [
          {
            name: "webkit",
            use: { browserName: "webkit" as const },
            testIgnore: "pictures.spec.ts",
          },
        ]
      : []),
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
