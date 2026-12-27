import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // `convex dev` 가 VITE_CONVEX_URL 을 적는 곳이다. 환경 변수가 있으면 그것이 이긴다.
  envDir: "../../packages/backend",
  // 작은 글꼴을 `data:` 로 넣으면 CSP 의 `font-src 'self'` 에 막힌다.
  build: { assetsInlineLimit: 0 },
  // 서버에서 그리지 않는다. 빌드는 `dist/client/_shell.html` 과 정적 파일만 쓴다(ADR-0027).
  plugins: [tailwindcss(), tanstackStart({ spa: { enabled: true } }), react()],
});
