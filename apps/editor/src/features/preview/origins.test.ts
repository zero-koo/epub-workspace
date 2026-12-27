import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { BLOB_ORIGINS } from "../../../csp.js";

const PREVIEW_APP = resolve(import.meta.dirname, "../../../../preview");

it("미리보기의 CSP 는 편집기와 같은 저장소의 이미지만 받는다", async () => {
  const [production, development] = await Promise.all(
    ["vercel.ts", "vite.config.ts"].map((file) => readFile(resolve(PREVIEW_APP, file), "utf8")),
  );
  expect(production).toContain(`img-src ${BLOB_ORIGINS.production};`);
  expect(development).toContain(`assets: "${BLOB_ORIGINS.development}"`);
});
