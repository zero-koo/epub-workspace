import { createRouter, parseSearchWith, stringifySearchWith } from "@tanstack/react-router";
import { Failed } from "./fallbacks.js";
import { routeTree } from "./routeTree.gen.js";
import { NotFound } from "./ui/states.js";

export function getRouter() {
  return createRouter({
    routeTree,
    defaultErrorComponent: Failed,
    defaultNotFoundComponent: () => <NotFound />,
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

  interface StaticDataRouteOption {
    /** 로그인하지 않아도 열린다. 적지 않은 주소는 모두 로그인해야 열린다. */
    isPublic?: boolean;
    /** 건너뛰기 링크를 화면이 따로 둔다. */
    hasOwnSkipLinks?: boolean;
  }
}
