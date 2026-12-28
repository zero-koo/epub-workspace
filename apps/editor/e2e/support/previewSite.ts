import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { build, type PreviewServer, preview } from "vite";

/** 체크아웃 `root` 의 미리보기 사이트를 `outDir` 에 빌드해 빈 포트에 띄운다. 여러 워커가 함께 돌아 5174 를 열 수 없다. */
export async function startPreviewSite(
  root: string,
  outDir: string,
): Promise<{ origin: string; close: PreviewServer["close"] }> {
  const app = join(root, "apps/preview");
  await build({ root: app, logLevel: "warn", build: { outDir, emptyOutDir: true } });
  const site = await preview({
    root: app,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  const { port } = site.httpServer.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, close: async () => await site.close() };
}
