/** 부품 모음을 넣은 빌드. 앱의 설정 그대로이고 결과를 두는 곳만 다르다. */

import { resolve } from "node:path";
import process from "node:process";
import { defineConfig, loadConfigFromFile, mergeConfig } from "vite";

export default defineConfig(async (env) => {
  const outDir = process.env.PARTS_OUT_DIR;
  const app = await loadConfigFromFile(env, resolve(import.meta.dirname, "../../vite.config.ts"));
  if (outDir === undefined || app === null) {
    throw new Error("PARTS_OUT_DIR 이나 앱의 Vite 설정이 없습니다.");
  }
  // `--outDir` 로 주면 프리렌더가 모른다. 설정 파일을 다시 읽기 때문이다.
  // 캐시를 나누는 것은 Vite 가 캐시 폴더마다 빌드를 하나만 허락해서다.
  return mergeConfig(app.config, {
    build: { outDir },
    // 주소를 `localhost` 로 두면 IPv6 에만 붙어, CI 의 컨테이너에서 프리렌더가 닿지 못한다.
    preview: { host: "127.0.0.1" },
    cacheDir: `node_modules/.vite-parts/${outDir}`,
  });
});
