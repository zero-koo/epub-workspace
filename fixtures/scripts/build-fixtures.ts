// biome-ignore-all lint/correctness/noNodejsModules: Node 에서 직접 돌리는 스크립트다
/** `synthetic/` 의 픽스처와 `SHA256SUMS` 를 다시 만든다. */

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { checksumLines, FIXTURES, sha256, toEpub } from "../src/synthetic.ts";

const FOLDER = join(import.meta.dirname, "../synthetic");

const sums = await Promise.all(
  FIXTURES.map(async (fixture) => {
    const bytes = await toEpub(fixture);
    if (!fixture.isLarge) {
      await writeFile(join(FOLDER, fixture.name), bytes);
    }
    return [fixture.name, sha256(bytes)] as const;
  }),
);
await writeFile(join(FOLDER, "SHA256SUMS"), checksumLines(sums));
