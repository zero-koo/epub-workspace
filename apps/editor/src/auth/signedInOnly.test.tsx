// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Login } from "./login.js";
import { AuthContext, type AuthPhase } from "./provider.js";
import { rememberedReturnTo, rememberReturnTo } from "./returnTo.js";
import { SignedInOnly } from "./signedInOnly.js";

// 모듈을 부를 때 Convex 클라이언트를 만든다. 붙지는 않는다.
vi.hoisted(() => vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:1"));

let root: Root;
let firstPhase: AuthPhase;
let setPhase: (phase: AuthPhase) => void;

/** 한 가지를 하고 화면이 다 바뀔 때까지 기다린다. `act` 가 주는 것은 Promise 가 아니라 thenable 이다. */
const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  sessionStorage.clear();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});

afterEach(async () => {
  await settle(() => root.unmount());
});

function App() {
  const [phase, set] = useState(firstPhase);
  setPhase = set;
  return (
    <AuthContext value={{ phase, signOut: vi.fn() }}>
      <Outlet />
    </AuthContext>
  );
}

const Book = () => (
  <SignedInOnly>
    <textarea />
  </SignedInOnly>
);

/** 책 화면 하나와 로그인 화면이 있는 앱. 로그인 상태는 `become` 으로 바꾼다. */
async function open(address: string, phase: AuthPhase) {
  firstPhase = phase;
  const rootRoute = createRootRoute({ component: App });
  const login = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: Login });
  const book = createRoute({
    getParentRoute: () => rootRoute,
    path: "/book",
    component: Book,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([login, book]),
    history: createMemoryHistory({ initialEntries: [address] }),
  });
  await settle(() => root.render(<RouterProvider router={router as never} />));
  return router;
}

const manuscript = () => document.querySelector("textarea");
const become = async (phase: AuthPhase) => await settle(() => setPhase(phase));

it("확인하는 동안에는 작가의 화면을 그리지 않는다", async () => {
  await open("/book", "checking");
  expect(manuscript()).toBeNull();
  await become("signed-in");
  expect(manuscript()).not.toBeNull();
});

it("쓰는 도중 세션이 끝나면 화면을 그대로 두고 배너를 띄우며, 이어지면 배너가 없어진다", async () => {
  const router = await open("/book", "signed-in");
  const before = manuscript()!;
  before.value = "쓰던 글";

  await become("signed-out");
  expect(document.querySelector("[role=alert]")?.textContent).toContain("로그인이 풀렸습니다.");
  expect(manuscript()).toBe(before);
  expect(manuscript()?.value).toBe("쓰던 글");
  expect(router.state.location.pathname).toBe("/book");

  await become("signed-in");
  expect(document.querySelector("[role=alert]")).toBeNull();
  expect(manuscript()).toBe(before);
});

it("「다시 로그인」은 쓰던 주소를 기억하고 로그인 화면을 연다", async () => {
  const router = await open("/book?at=1", "signed-in");
  await become("signed-out");
  await settle(() => document.querySelector("button")?.click());

  expect(router.state.location.pathname).toBe("/login");
  expect(rememberedReturnTo()).toBe("/book?at=1");
});

it("로그아웃하면 배너 없이 로그인 화면으로 가고 보던 주소를 남기지 않는다", async () => {
  const router = await open("/book", "signed-in");
  await become("leaving");

  expect(router.state.location.pathname).toBe("/login");
  expect(manuscript()).toBeNull();
  expect(rememberedReturnTo()).toBe("/");
});

it("이미 로그인했으면 로그인 화면이 가려던 주소로 보내고, 열리면 그 주소를 잊는다", async () => {
  rememberReturnTo("/book?at=1");
  const router = await open("/login", "signed-in");

  expect(router.state.location.href).toBe("/book?at=1");
  expect(manuscript()).not.toBeNull();
  expect(rememberedReturnTo()).toBe("/");
});
