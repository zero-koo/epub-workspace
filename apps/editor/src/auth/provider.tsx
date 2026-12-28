import { ConvexAuthProvider, useAuthActions } from "@convex-dev/auth/react";
import { api } from "@epub/backend/convex/_generated/api.js";
import { ConvexReactClient, useConvexAuth } from "convex/react";
import { createContext, type ReactNode, use, useMemo, useState } from "react";
import { endLeaving, forgetSession } from "./leaving.js";
import { forgetReturnTo } from "./returnTo.js";

const client = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

/** `leaving` 은 작가가 로그아웃을 누른 뒤 세션이 없어질 때까지다. */
export type AuthPhase = "checking" | "signed-in" | "leaving" | "signed-out";

export interface Auth {
  phase: AuthPhase;
  signOut: () => Promise<void>;
}

/** `useAuth` 로 읽는다. 테스트만 직접 넣는다. */
export const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider api={api.auth} client={client}>
      <PhaseProvider>{children}</PhaseProvider>
    </ConvexAuthProvider>
  );
}

function PhaseProvider({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();
  const [isLeaving, setIsLeaving] = useState(false);

  const auth = useMemo<Auth>(
    () => ({
      phase: phaseOf({ isLoading, isAuthenticated, isLeaving }),
      signOut: async () => {
        setIsLeaving(true);
        forgetReturnTo();
        const forgotten = forgetSession();
        await signOut();
        setIsLeaving(false);
        await forgotten;
        endLeaving();
      },
    }),
    [isLoading, isAuthenticated, isLeaving, signOut],
  );

  return <AuthContext value={auth}>{children}</AuthContext>;
}

function phaseOf(state: Record<"isLoading" | "isAuthenticated" | "isLeaving", boolean>): AuthPhase {
  if (state.isLeaving) {
    return "leaving";
  }
  if (state.isLoading) {
    return "checking";
  }
  return state.isAuthenticated ? "signed-in" : "signed-out";
}

/** 로그인 상태와 로그아웃. 로그아웃은 작가의 화면을 먼저 닫고 `/login` 으로 보낸다. */
export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (auth === null) {
    throw new Error("useAuth 는 AuthProvider 안에서만 쓴다");
  }
  return auth;
}
