import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // CI 는 코어 4개에서 모든 패키지의 테스트를 함께 돌린다. 혼자 돌면 1초가 안 되는 테스트도 5초를 넘긴 적이 있다.
    testTimeout: 20_000,
  },
});
