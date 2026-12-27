import {
  type OauthFlowError,
  useOauth,
  useSignInWithGoogle,
} from "@convex-dev/auth/methods/google/react";
import { api } from "@epub/backend/convex/_generated/api.js";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BRAND } from "../brand.js";
import { GoogleLogo } from "./googleLogo.js";
import { useAuth } from "./provider.js";
import { rememberedReturnTo } from "./returnTo.js";

const FAILED = "로그인하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.";

const messageFor = ({ error }: OauthFlowError): string =>
  error === "ACCESS_DENIED" ? "로그인을 마치지 않았습니다. 다시 시도해 주세요." : FAILED;

/** 로그인(docs/SCREENS.md §4). */
export function Login() {
  const { phase } = useAuth();
  return (
    <main className="flex flex-col items-center px-6 pt-[30vh] text-center">
      <h1 className="font-semibold text-title">{BRAND.name}</h1>
      {phase === "signed-in" && <GoBack />}
      {phase === "signed-out" && <SignIn />}
    </main>
  );
}

function GoBack() {
  const { history } = useRouter();
  useEffect(() => history.replace(rememberedReturnTo()), [history]);
  return null;
}

function SignIn() {
  const { signIn } = useSignInWithGoogle(api.auth);
  const { flowError } = useOauth();
  const [step, setStep] = useState<"ready" | "moving" | "failed">("ready");
  const isMoving = step === "moving";

  // Google 에서 뒤로 가기로 돌아오면 브라우저가 누른 채로 얼려 둔 화면을 그대로 보일 수 있다.
  useEffect(() => {
    const wake = ({ persisted }: PageTransitionEvent) => {
      if (persisted) {
        setStep("ready");
      }
    };
    window.addEventListener("pageshow", wake);
    return () => window.removeEventListener("pageshow", wake);
  }, []);

  const start = async () => {
    if (isMoving) {
      return;
    }
    setStep("moving");
    const { status } = await signIn();
    if (status === "error") {
      setStep("failed");
    }
  };

  const flowMessage = flowError === null ? null : messageFor(flowError);
  const message = step === "failed" ? FAILED : flowMessage;
  return (
    <>
      <p className="mt-2 text-muted">{BRAND.tagline}</p>
      {message !== null && (
        <p className="mt-6 text-danger" role="alert">
          {message}
        </p>
      )}
      <button
        aria-disabled={isMoving}
        className="google-button mt-6"
        onClick={() => void start()}
        type="button"
      >
        <GoogleLogo />
        {isMoving ? "Google로 이동하는 중" : "Google로 계속하기"}
      </button>
    </>
  );
}
