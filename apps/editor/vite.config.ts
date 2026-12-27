import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

/** `convex dev` 가 VITE_CONVEX_URL 을 적는 곳이다. 같은 이름의 환경 변수가 있으면 그것이 이긴다. */
const envDir = "../../packages/backend";

export default defineConfig(({ mode }) => {
  if (!URL.canParse(loadEnv(mode, envDir).VITE_CONVEX_URL ?? "")) {
    throw new Error(
      "VITE_CONVEX_URL 이 없습니다. packages/backend 에서 `CONVEX_AGENT_MODE=anonymous pnpm exec convex dev --once` 를 돌리세요.",
    );
  }
  return {
    envDir,
    // 작은 글꼴을 `data:` 로 넣으면 CSP 의 `font-src 'self'` 에 막힌다.
    build: { assetsInlineLimit: 0 },
    // 셸을 뽑을 때 Vite 가 띄운 서버에 붙는다. `localhost` 로 두면 바깥 IPv6 주소가 없는 컨테이너에서 서버는 `::1` 에
    // 뜨고 요청은 `127.0.0.1` 로 가서 빌드가 실패한다.
    preview: { host: "127.0.0.1" },
    // 서버에서 그리지 않는다. 빌드에서 쓰는 것은 `dist/client` 의 정적 파일뿐이다(ADR-0027).
    plugins: [tailwindcss(), tanstackStart({ spa: { enabled: true } }), react()],
  };
});
