// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/** 다른 패키지의 테스트가 만든 EPUB 을 검증한다. 제품 코드에서 부르지 않는다. */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoUnexpectedIssues, readKnownWarnings } from "./knownWarnings.js";
import { openToolchain } from "./toolchain.js";
import { validateEpub } from "./validate.js";

/**
 * 테스트는 JVM 여러 개가 CPU 를 나눠 쓴다. 최적화 컴파일러를 끄면 한 번에 쓰는 CPU 시간이 8~11초에서 3초쯤으로 준다
 * (docs/ARCHITECTURE.md §12.1).
 */
const JVM_OPTIONS = ["-XX:TieredStopAtLevel=1"];

/**
 * 오류가 있거나 `KNOWN_WARNINGS.md` 에 `fixture` 로 적어 두지 않은 경고가 있으면 던진다. 남은 이슈의 규칙 id 를 준다.
 */
export async function checkFixture(
  fixture: string,
  epub: Uint8Array | AsyncIterable<Uint8Array>,
): Promise<string[]> {
  const folder = await mkdtemp(join(tmpdir(), "epub-fixture-"));
  try {
    const path = join(folder, "book.epub");
    await writeFile(path, epub);
    const outcome = await validateEpub(await openToolchain(), path, JVM_OPTIONS);
    assertNoUnexpectedIssues(fixture, outcome, await readKnownWarnings());
    return outcome.status === "checked" ? outcome.issues.map(({ code }) => code) : [];
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
