import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Convex 의 기본 런타임과 가장 가까운 환경이다. Node 가 필요한 파일은 맨 위에 따로 적는다.
    environment: "edge-runtime",
    // Convex 가 배포마다 넣어 주는 값. Convex Auth 가 토큰의 발급자를 확인할 때 읽는다.
    env: { CONVEX_CLOUD_URL: "https://backend.example" },
    include: ["tests/**/*.test.ts"],
  },
});
