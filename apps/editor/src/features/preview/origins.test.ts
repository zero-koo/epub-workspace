import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { BLOB_ORIGINS, PREVIEW_ORIGINS } from "../../../csp.js";

const PREVIEW_APP = resolve(import.meta.dirname, "../../../../preview");

it("미리보기의 CSP 는 편집기와 같은 저장소의 이미지만 받는다", async () => {
  const [production, development] = await Promise.all(
    ["vercel.ts", "vite.config.ts"].map((file) => readFile(resolve(PREVIEW_APP, file), "utf8")),
  );
  expect(production).toContain(`img-src ${BLOB_ORIGINS.production};`);
  expect(development).toContain(`assets: "${BLOB_ORIGINS.development}"`);
});

it("원고를 보내는 곳은 ADR-0013 에 적은 우리 사이트다", async () => {
  const adr = resolve(
    PREVIEW_APP,
    "../../docs/adr/0013-preview-and-assets-live-on-separate-sites.md",
  );
  const { host } = /주소는 `(?<host>[^`]+)` 이고/u.exec(await readFile(adr, "utf8"))!.groups!;
  expect(PREVIEW_ORIGINS.production).toBe(`https://${host}`);
});
