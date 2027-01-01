/**
 * 로그인한 작가(docs/ARCHITECTURE.md §3). 로컬 관리자 키로 Convex Auth 의 내부 함수를 불러 세션을 만든다. 배포되는
 * 함수에는 테스트용 로그인이 없다.
 */

import { internal } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { ConvexHttpClient } from "convex/browser";
import { type FunctionReference, makeFunctionReference } from "convex/server";
import type { Stack } from "./stack/index.js";

const DAY_SECONDS = 24 * 60 * 60;
const NOT_ALPHANUMERIC = /[^a-zA-Z0-9]/gu;

type Backend = Pick<Stack, "adminKey" | "convexUrl">;

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export interface Author {
  userId: Id<"users">;
  /** 이 작가로 로그인한 클라이언트. 화면을 거치지 않고 책을 심을 때 쓴다. */
  convex: ConvexHttpClient;
  tokens: Tokens;
}

/** 관리자 키로 내부 함수와 컴포넌트의 함수를 부르는 길. 타입에는 없고 Convex CLI 가 쓴다. */
type AdminClient = ConvexHttpClient & {
  setAdminAuth: (key: string) => void;
  function: (
    // biome-ignore lint/suspicious/noExplicitAny: Convex 의 함수 참조는 인자와 결과가 any 여야 모든 함수를 받는다
    ref: FunctionReference<any, any>,
    componentPath: string | undefined,
    args: object,
  ) => Promise<unknown>;
};

const signIn = makeFunctionReference<"mutation">("public:_internal_dangerous_signIn");

/** 부를 때마다 새 작가다. 서로의 책을 보지 못하므로 테스트를 나란히 돌려도 된다. */
export async function createAuthor(stack: Backend): Promise<Author> {
  const method = { name: "google", profile: { id: "signed-in-tests", emailVerified: false } };
  const userId = (await adminOf(stack).function(internal.users.create, undefined, {
    method,
  })) as Id<"users">;
  const tokens = await startSession(stack, userId);
  const convex = new ConvexHttpClient(stack.convexUrl, { logger: false });
  convex.setAuth(tokens.accessToken);
  return { userId, convex, tokens };
}

/** 기기마다 세션이 다르다. 한 세션을 나눠 쓰면 먼저 새로 받은 쪽만 로그인이 남는다. */
export async function startSession(stack: Backend, userId: Id<"users">): Promise<Tokens> {
  // 두 수명은 배포에 남는 설정이라 앱이 쓰는 기본값과 같게 준다.
  return (await adminOf(stack).function(signIn, "auth", {
    claims: { method: "google", profile: {} },
    componentPath: "authGoogle",
    userId,
    accessTokenTtlSeconds: 15 * 60,
    refreshInactivityTimeoutSeconds: 30 * DAY_SECONDS,
    sessionMaxLifetimeSeconds: 30 * DAY_SECONDS,
  })) as Tokens;
}

function adminOf({ convexUrl, adminKey }: Backend): AdminClient {
  const admin = new ConvexHttpClient(convexUrl, { logger: false }) as AdminClient;
  admin.setAdminAuth(adminKey);
  return admin;
}

/** 이 작가로 로그인한 브라우저의 `storageState`. 열쇠의 이름은 `@convex-dev/auth/browser` 가 짓는 것과 같다. */
export function signedInState(
  { tokens }: Pick<Author, "tokens">,
  { appOrigin, convexUrl }: { appOrigin: string; convexUrl: string },
) {
  const suffix = convexUrl.replace(NOT_ALPHANUMERIC, "");
  return {
    cookies: [],
    origins: [
      {
        origin: appOrigin,
        localStorage: [
          { name: `__convexAuthJWT_${suffix}`, value: tokens.accessToken },
          { name: `__convexAuthRefreshToken_${suffix}`, value: tokens.refreshToken },
        ],
      },
    ],
  };
}
