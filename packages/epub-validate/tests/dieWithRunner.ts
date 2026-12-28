// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * vitest 의 본 프로세스가 죽으면 테스트를 돌리던 이 프로세스도 끝낸다. 그러지 않으면 돌던 테스트를 마칠 때까지 남는다.
 *
 * vitest 가 `process.exit` 를 막아 두어 신호로 끝낸다.
 */

import process from "node:process";

process.once("disconnect", () => process.kill(process.pid, "SIGKILL"));
