/**
 * 로그아웃을 시작한 작가. 다 끝나기 전에 새로고침하거나 새 탭을 열어도 이어서 끝낼 수 있게 이 기기에 적어 둔다
 * (docs/SCREENS.md §5).
 */

import { JWT_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY } from "@convex-dev/auth/browser";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { wait } from "../lib/insist.js";

const KEY = "leaving";
/** 잠금이 풀린 것보다 다른 탭이 적은 `localStorage` 가 늦게 보이는 브라우저가 있다(webkit). */
const SEEN_WITHIN_MS = 1000;
const NOT_ALPHANUMERIC = /[^a-zA-Z0-9]/gu;

/** 저장 공간을 막은 브라우저에는 지울 것도 이어서 할 것도 없다. */
function attempt<Value>(run: () => Value): Value | null {
  try {
    return run();
  } catch {
    return null;
  }
}

export const startLeaving = (userId: Id<"users">): void => {
  attempt(() => localStorage.setItem(KEY, userId));
};
export const endLeaving = (): void => {
  attempt(() => localStorage.removeItem(KEY));
};
export const leavingAuthor = () => attempt(() => localStorage.getItem(KEY)) as Id<"users"> | null;

/**
 * 이 기기의 로그인을 지운다. `@convex-dev/auth` 는 서버의 답을 받은 뒤에야 지워, 그 사이에 연 화면은 로그인된 채다.
 *
 * 부르자마자 한 번 지우고, 어느 탭에서든 하던 로그인 갱신이 끝나면 또 지운다. 그 갱신이 적어 둔 새 로그인이 있었으면 참을
 * 준다. 갱신이 끝나지 않으면 답하지 않는다. 열쇠와 잠금의 이름은 그 라이브러리가 짓는 것과 같다(ADR-0022).
 */
export async function forgetSession(): Promise<boolean> {
  const deployment = import.meta.env.VITE_CONVEX_URL.replace(NOT_ALPHANUMERIC, "");
  const refreshToken = `${REFRESH_TOKEN_STORAGE_KEY}_${deployment}`;
  /** 지울 로그인이 있었는지 답한다. */
  const erase = (): boolean =>
    attempt(() => {
      const isLeft = localStorage.getItem(refreshToken) !== null;
      localStorage.removeItem(`${JWT_STORAGE_KEY}_${deployment}`);
      localStorage.removeItem(refreshToken);
      return isLeft;
    }) ?? false;
  erase();
  const isRewritten = await navigator.locks.request(refreshToken, erase);
  await wait(SEEN_WITHIN_MS);
  return erase() || isRewritten;
}
