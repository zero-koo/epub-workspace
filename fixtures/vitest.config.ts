import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // epubcheck 를 돌리는 테스트가 많다. CI 는 CPU 가 적어 개발자 컴퓨터보다 몇 배 느리다.
    testTimeout: 60_000,
    // 테스트마다 JVM 을 하나씩 띄운다. CI 의 코어 4개보다 많이 띄우면 하나하나가 느려진다.
    maxConcurrency: 4,
    // 테스트마다 걸린 시간을 적어 epubcheck 가 제한 시간에 얼마나 가까운지 CI 에서 본다.
    reporters: ["verbose"],
  },
});
