import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Node 모듈이 없는 환경이다. 브라우저와 Convex 의 기본 런타임에서도 돌아야 한다.
    environment: "edge-runtime",
    include: ["tests/**/*.test.ts"],
  },
});
