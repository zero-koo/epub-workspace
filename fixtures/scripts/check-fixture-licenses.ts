// biome-ignore-all lint/correctness/noNodejsModules: Node 에서 직접 돌리는 스크립트다
/** `real/` 의 책과 라이선스 목록이 어긋나면 실패한다. */

import { join } from "node:path";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { findLicenseProblems } from "../src/licenses.ts";

const problems = await findLicenseProblems(join(import.meta.dirname, "../real"));
if (problems.length > 0) {
  throw new Error(`fixtures/real/LICENSES.json 을 고친다.\n${problems.join("\n")}`);
}
