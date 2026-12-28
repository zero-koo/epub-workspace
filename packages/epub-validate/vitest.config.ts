import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/temporaryFolder.ts"],
    setupFiles: ["tests/dieWithRunner.ts"],
    // epubcheck 한 번에 개발자 컴퓨터에서 4초쯤 걸린다. CI 는 CPU 가 적어 더 느리다.
    testTimeout: 60_000,
  },
});
