import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useHydrated,
  useMatches,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AuthProvider } from "../auth/provider.js";
import { Checking, SignedInOnly } from "../auth/signedInOnly.js";
import { BRAND } from "../brand.js";
import { Failed } from "../fallbacks.js";
import { ImportProgress } from "../features/imports/index.js";
import { finishLeaving } from "../features/recovery/finishLeaving.js";
import styles from "../styles.css?url";
import { THEME_SCRIPT } from "../theme.js";
import { Notices } from "../ui/notices.js";
import { SkipLinks } from "../ui/skipLinks.js";

// 셸은 서버에서도 만든다.
if (typeof document !== "undefined") {
  finishLeaving();
}

const SKIP_TO_MAIN = [{ id: "main", label: "본문으로 건너뛰기" }];

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: BRAND.name },
    ],
    links: [{ rel: "stylesheet", href: styles }],
    scripts: [{ children: THEME_SCRIPT }],
  }),
  shellComponent: Shell,
  component: Root,
  errorComponent: Failed,
});

function Shell({ children }: { children: ReactNode }) {
  return (
    // 셸의 스크립트가 React 보다 먼저 `data-theme` 을 붙인다.
    <html lang="ko" suppressHydrationWarning={true}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function Root() {
  const isPublic = useMatches({
    select: (matches) => matches.some(({ staticData }) => staticData.isPublic === true),
  });
  // 셸 하나로 모든 주소를 연다. 처음에는 셸과 같은 것을 그려야 React 가 이어받는다.
  if (!useHydrated()) {
    return <Checking />;
  }
  return (
    <AuthProvider>
      <SkipLinks isDefault={true} links={SKIP_TO_MAIN} />
      {isPublic ? (
        <Outlet />
      ) : (
        <SignedInOnly>
          <Outlet />
          <ImportProgress />
        </SignedInOnly>
      )}
      <Notices />
    </AuthProvider>
  );
}
