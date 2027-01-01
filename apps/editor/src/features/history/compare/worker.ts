/** 화면 밖에서 견준다. 아주 다른 긴 챕터는 몇 초가 걸린다. */

import { compare } from "./compare.js";

globalThis.addEventListener("message", ({ data }: MessageEvent<Parameters<typeof compare>>) => {
  globalThis.postMessage(compare(...data));
});
