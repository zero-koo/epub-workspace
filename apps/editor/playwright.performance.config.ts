import { defineConfig } from "@playwright/test";
import common from "./playwright.config.js";

/** 속도를 잰다. 다른 테스트와 함께 돌면 서로 느려지므로 따로, 하나씩 돌린다. */
export default defineConfig({
  ...common,
  testIgnore: [],
  testMatch: "performance.spec.ts",
  workers: 1,
  // 추적을 적는 일이 재는 시간에 섞인다.
  use: { ...common.use, trace: "off" },
  // 다시 돌려 넘기지 않는다. 흔들림은 게이트의 두 조건이 거른다.
  retries: 0,
  projects: [{ name: "chromium" }],
});
