// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Auth, AuthProvider, useAuth } from "./provider.js";
import { rememberedReturnTo, rememberReturnTo } from "./returnTo.js";

const convex = vi.hoisted(() => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:1");
  return { state: { isLoading: true, isAuthenticated: false }, signOut: vi.fn() };
});

vi.mock("convex/react", () => ({
  ConvexReactClient: vi.fn(),
  useConvexAuth: () => convex.state,
}));
vi.mock("@convex-dev/auth/react", () => ({
  ConvexAuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuthActions: () => ({ signOut: convex.signOut }),
}));

let root: Root;
let auth: Auth;

function Screen() {
  auth = useAuth();
  return null;
}

function phaseWhen(state: typeof convex.state) {
  convex.state = state;
  act(() =>
    root.render(
      <AuthProvider>
        <Screen />
      </AuthProvider>,
    ),
  );
  return auth.phase;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  root = createRoot(document.createElement("div"));
});

afterEach(() => act(() => root.unmount()));

it("Convex 의 상태를 화면이 쓰는 단계로 바꾼다", () => {
  expect(phaseWhen({ isLoading: true, isAuthenticated: false })).toBe("checking");
  expect(phaseWhen({ isLoading: false, isAuthenticated: true })).toBe("signed-in");
  expect(phaseWhen({ isLoading: false, isAuthenticated: false })).toBe("signed-out");
});

it("로그아웃하는 동안은 세션이 끝난 것과 구별하고, 돌아갈 주소를 잊는다", async () => {
  const revoked = Promise.withResolvers<void>();
  convex.signOut.mockReturnValue(revoked.promise);
  phaseWhen({ isLoading: false, isAuthenticated: true });
  rememberReturnTo("/book");

  let left = Promise.resolve();
  act(() => {
    left = auth.signOut();
  });
  expect(auth.phase).toBe("leaving");
  expect(rememberedReturnTo()).toBe("/");
  expect(phaseWhen({ isLoading: false, isAuthenticated: false })).toBe("leaving");

  await Promise.resolve(
    act(async () => {
      revoked.resolve();
      await left;
    }),
  );
  expect(auth.phase).toBe("signed-out");
});
