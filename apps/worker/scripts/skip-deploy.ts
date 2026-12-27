// biome-ignore-all lint/correctness/noNodejsModules: Vercel 이 빌드 전에 돌린다
/** Vercel 의 `ignoreCommand`. 0 으로 끝나면 배포를 건너뛰고, 1 이면 빌드한다. */

import { resolve } from "node:path";
import process from "node:process";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { isAffected } from "./lib/affected.ts";

// biome-ignore lint/style/noProcessEnv: Vercel 은 앞 배포의 커밋을 환경 변수로만 준다
const since = process.env.VERCEL_GIT_PREVIOUS_SHA;
process.exitCode = isAffected(resolve(import.meta.dirname, "../../.."), since) ? 1 : 0;
