import { createRouter, parseSearchWith, stringifySearchWith } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen.js";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    // 기본값은 `?at=3.10` 을 숫자 3.1 로 읽는다. 값은 모두 글자로 둔다.
    parseSearch: parseSearchWith((value) => value),
    stringifySearch: stringifySearchWith(String),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
