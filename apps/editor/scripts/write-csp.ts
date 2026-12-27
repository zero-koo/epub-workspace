// biome-ignore-all lint/correctness/noNodejsModules: 빌드할 때 Node 에서 돈다
/** `vite build` 가 만든 셸에 CSP 를 적는다. 스크립트의 해시가 빌드마다 바뀌어 미리 적어 둘 수 없다(ADR-0027). */

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { loadEnv } from "vite";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { BLOB_ORIGINS, PREVIEW_ORIGINS } from "../csp.ts";
// biome-ignore lint/correctness/useImportExtensions: 위와 같다
import { withCsp } from "./shellCsp.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SHELL = resolve(ROOT, "dist/client/_shell.html");

// vite.config.ts 와 같은 곳에서 읽어야 화면이 붙는 주소와 허용한 주소가 같다.
const { VITE_CONVEX_URL: convexUrl = "" } = loadEnv(
  "production",
  resolve(ROOT, "../../packages/backend"),
);
// biome-ignore lint/style/noProcessEnv: Vercel 이 어느 환경의 빌드인지 알려 주는 길이다
const environment = process.env.VERCEL_ENV === "production" ? "production" : "development";
const blobOrigin = BLOB_ORIGINS[environment];
const previewOrigin = PREVIEW_ORIGINS[environment];

await writeFile(
  SHELL,
  withCsp(await readFile(SHELL, "utf8"), { convexUrl, blobOrigin, previewOrigin }),
);
