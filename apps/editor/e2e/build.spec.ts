/** 배포하는 빌드에 개발용 화면이 섞이지 않는지 본다. */

import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("배포하는 빌드에는 부품 모음이 없다", async () => {
  // 테스트 서버가 먼저 빌드해 둔 것이다(playwright.config.ts).
  const assets = resolve(import.meta.dirname, "../dist/client/assets");
  const scripts = (await readdir(assets)).filter((file) => file.endsWith(".js"));
  const contents = await Promise.all(
    scripts.map(async (file) => await readFile(resolve(assets, file), "utf8")),
  );

  expect(contents.some((script) => script.includes("본문으로 건너뛰기"))).toBe(true);
  expect(scripts.filter((_, at) => /부품 모음|원고가 오는 자리/u.test(contents[at] ?? ""))).toEqual(
    [],
  );
});
