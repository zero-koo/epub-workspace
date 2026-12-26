import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { epubsIn } from "../src/licenses.js";
import { checksumLines, FIXTURES, sha256, toEpub } from "../src/synthetic.js";

const FOLDER = join(import.meta.dirname, "../synthetic");
const REGENERATE =
  "생성기를 고쳤으면 FIXTURE_GENERATOR_VERSION 을 올리고 `pnpm --filter @epub/fixtures generate` 를 돌린다";

it("같은 시드와 버전이면 커밋된 것과 바이트까지 같다", async () => {
  const sums = await Promise.all(
    FIXTURES.map(async (fixture) => [fixture.name, sha256(await toEpub(fixture))] as const),
  );
  expect(checksumLines(sums), REGENERATE).toBe(await readFile(join(FOLDER, "SHA256SUMS"), "utf8"));

  const committed = await epubsIn(FOLDER);
  const small = FIXTURES.filter(({ isLarge }) => !isLarge).map(({ name }) => name);
  expect(committed).toEqual(small.toSorted());
  const made = new Map(sums);
  for (const name of committed) {
    // biome-ignore lint/performance/noAwaitInLoops: 어긋난 파일 하나를 이름으로 알린다
    expect(sha256(await readFile(join(FOLDER, name))), `${name}: ${REGENERATE}`).toBe(
      made.get(name),
    );
  }
});
