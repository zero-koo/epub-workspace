import { defineConfig } from "vitest/config";

/** 다른 테스트와 함께 돌면 서로 느려지므로 따로 돌린다. */
export default defineConfig({
  test: {
    include: ["performance/**/*.test.ts"],
    // 예산(30초)을 넘긴 것은 제한 시간이 아니라 게이트가 알린다.
    testTimeout: 600_000,
  },
});
