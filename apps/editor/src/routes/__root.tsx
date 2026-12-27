import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BRAND } from "../brand.js";
import { ImportProgress } from "../features/imports/index.js";
import styles from "../styles.css?url";
import { Notices } from "../ui/notices.js";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: BRAND.name },
    ],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  shellComponent: Shell,
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: Failed,
});

function Shell({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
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
  return (
    <>
      <Outlet />
      <ImportProgress />
      <Notices />
    </>
  );
}

function NotFound() {
  return (
    <main className="p-6">
      <h1 className="font-semibold text-title">찾을 수 없습니다.</h1>
      <p className="mt-2 text-muted">지웠거나 볼 수 없는 책입니다.</p>
      <Link className="mt-4 inline-block underline" to="/">
        서재로
      </Link>
    </main>
  );
}

/** 오류의 글과 코드는 보이지 않는다(docs/SCREENS.md §3.1). */
function Failed() {
  return (
    <main className="p-6">
      <h1 className="font-semibold text-title">문제가 생겼습니다.</h1>
      <p className="mt-2 text-muted">잠시 뒤에 다시 시도해 주세요.</p>
      <a className="mt-4 inline-block underline" href="/">
        서재로
      </a>
    </main>
  );
}
