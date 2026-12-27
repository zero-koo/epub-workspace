// biome-ignore-all lint/correctness/noNodejsModules: Sandbox 안의 Node 에서 돈다
/** 받은 파일을 로컬과 같은 러너로 검증하고 결과를 적는다. 인자는 `.epub` 과 결과를 적을 곳이다. */

import { writeFile } from "node:fs/promises";
import process from "node:process";
import { openToolchain } from "../toolchain.js";
import { validateEpub } from "../validate.js";

const [epub = "", outcome = ""] = process.argv.slice(2);

await writeFile(outcome, JSON.stringify(await validateEpub(await openToolchain(), epub)));
