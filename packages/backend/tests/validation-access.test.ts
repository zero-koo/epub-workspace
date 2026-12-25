// @vitest-environment node

import { expect, it } from "vitest";
import { backendFiles, publicFunctions } from "./audit.js";

/** 캐시 테이블이나 그것을 읽는 함수의 이름이 나오는 파일. 여기에는 공개 함수를 두지 않는다(ADR-0012). */
const CACHE_FILES = new Set(["cleanup/validation.ts", "schema.ts", "validation.ts"]);
const CACHE_NAMES = /validationResults|cachedResult/u;

it("해시로 검증 캐시를 읽는 공개 함수가 없다", async () => {
  const files = await backendFiles();
  const cacheFiles = files.filter(({ source }) => CACHE_NAMES.test(source));

  expect(new Set(cacheFiles.map(({ path }) => path))).toEqual(CACHE_FILES);
  expect(cacheFiles.flatMap(publicFunctions)).toEqual([]);
});
