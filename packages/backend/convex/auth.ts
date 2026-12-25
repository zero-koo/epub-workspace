/**
 * 로그인(ADR-0022). 여기서 내보내는 공개 함수는 로그인 전에 돌아 소유자 래퍼를 거치지 않는다. 이름은
 * `tests/audit-exceptions.ts` 에 있다.
 */

import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { components, internal } from "./_generated/api.js";
import { env } from "./_generated/server.js";

const core = setupConvexAuth({ component: components.auth });

export const { signOut, refreshSession, isAuthenticated } = core;

export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(core, {
  component: components.authGoogle,
  // 값이 없으면 어디로도 돌아가지 못해 로그인을 시작할 수 없다.
  allowedRedirectOrigins: env.SITE_URL === undefined ? [] : [env.SITE_URL],
}).attachUserCallbacks({ createUser: internal.users.create });
