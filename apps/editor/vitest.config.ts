import { defineConfig } from "vitest/config";

// 앱의 vite.config.ts 를 읽지 않는다. TanStack Start 의 플러그인은 단위 테스트에 쓸 일이 없다.
export default defineConfig({
  test: {
    // DOM 이 필요한 파일은 맨 위에 `// @vitest-environment jsdom` 을 적는다.
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    // Node 25 부터 있는 빈 `localStorage` 가 jsdom 의 것을 가린다.
    execArgv: ["--no-experimental-webstorage"],
    // CI 는 코어 4개에서 모든 패키지의 테스트를 함께 돌린다. 혼자 돌면 1초가 안 되는 테스트도 5초를 넘긴 적이 있다.
    testTimeout: 20_000,
  },
});
