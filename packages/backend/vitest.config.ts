import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Convex 의 기본 런타임과 가장 가까운 환경이다. Node 가 필요한 파일은 맨 위에 따로 적는다.
    environment: "edge-runtime",
    include: ["tests/**/*.test.ts"],
  },
});
