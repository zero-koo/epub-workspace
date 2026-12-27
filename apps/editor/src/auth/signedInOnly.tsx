import { Navigate, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { BRAND } from "../brand.js";
import { useAuth } from "./provider.js";
import { forgetReturnTo, rememberReturnTo } from "./returnTo.js";

/**
 * 로그인해야 열리는 화면의 문. 로그인하지 않았으면 가려던 주소를 적어 두고 `/login` 으로 보낸다. 쓰는 도중 세션이
 * 끝나면 화면을 닫지 않고 배너만 띄운다. 닫으면 저장하지 못한 글이 화면에서 사라진다(docs/SCREENS.md §4).
 */
export function SignedInOnly({ children }: { children: ReactNode }) {
  const { phase } = useAuth();
  const [hasEntered, setHasEntered] = useState(false);
  if (phase === "signed-in" && !hasEntered) {
    setHasEntered(true);
  }

  if (phase === "leaving") {
    return <Navigate replace={true} to="/login" />;
  }
  if (hasEntered) {
    return (
      <>
        {phase === "signed-out" && <SessionEndedBanner />}
        <Entered>{children}</Entered>
      </>
    );
  }
  return phase === "signed-out" ? <GoToLogin /> : <Checking />;
}

function Entered({ children }: { children: ReactNode }) {
  useEffect(forgetReturnTo, []);
  return children;
}

function GoToLogin() {
  const { history } = useRouter();
  useEffect(() => {
    rememberReturnTo(history.location.href);
    history.replace("/login");
  }, [history]);
  return null;
}

/** 로그인했는지 확인하는 중. 금방 끝나면 아무것도 보이지 않는다(docs/SCREENS.md §3.1). */
export function Checking() {
  return (
    <main aria-busy="true" className="appear-late px-6 pt-[30vh] text-center">
      <h1 className="font-semibold text-title">{BRAND.name}</h1>
    </main>
  );
}

function SessionEndedBanner() {
  const { history } = useRouter();
  const signInAgain = () => {
    rememberReturnTo(history.location.href);
    history.push("/login");
  };
  return (
    <div
      className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-line border-b bg-warning-bg px-4 py-2 text-warning"
      role="alert"
    >
      <p>로그인이 풀렸습니다. 쓰던 글은 이 기기에 남아 있습니다.</p>
      <button
        className="h-8 rounded-control border border-control bg-bg px-3 text-text"
        onClick={signInAgain}
        type="button"
      >
        다시 로그인
      </button>
    </div>
  );
}
