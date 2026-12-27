// biome-ignore-all lint/suspicious/noConsole: id 를 터미널에 적는 것이 하는 일이다
/**
 * 검증용 스냅샷을 만들어 id 를 적는다. 절차는 ADR-0025 「스냅샷 만들기와 바꾸기」에 있다.
 *
 * 스냅샷은 `VERCEL_OIDC_TOKEN` 의 프로젝트에 만들어진다. 하나가 약 1 GB 이고 Hobby 는 모두 15 GB 까지다.
 */

import { createSnapshot } from "../src/snapshot.js";

console.log(await createSnapshot());
