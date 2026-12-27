// biome-ignore-all lint/correctness/noNodejsModules: Node 에서 직접 돌리는 스크립트다
/** Node 는 `./ids.js` 로 적은 import 에서 `ids.ts` 를 찾지 않는다. `src/` 를 바로 돌리는 스크립트가 먼저 읽는다. */

import { registerHooks } from "node:module";

const EXTENSION = /\.js$/u;

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (context.parentURL?.includes("/node_modules/") || !EXTENSION.test(specifier)) {
        throw error;
      }
      return next(specifier.replace(EXTENSION, ".ts"), context);
    }
  },
});
