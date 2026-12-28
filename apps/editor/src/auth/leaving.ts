/**
 * 로그아웃을 시작한 작가. 원고를 지우는 동안 새로고침하거나 새 탭을 열어도 이어서 끝낼 수 있게 이 기기에 적어 둔다
 * (docs/SCREENS.md §5).
 */

import { JWT_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY } from "@convex-dev/auth/browser";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";

const KEY = "leaving";
const NOT_ALPHANUMERIC = /[^a-zA-Z0-9]/gu;

export const startLeaving = (userId: Id<"users">): void => localStorage.setItem(KEY, userId);
export const endLeaving = (): void => localStorage.removeItem(KEY);
export const leavingAuthor = () => localStorage.getItem(KEY) as Id<"users"> | null;

/**
 * 이 기기의 로그인을 지운다. `@convex-dev/auth` 는 서버의 답을 받은 뒤에야 지워, 그 사이에 연 화면은 로그인된 채다. 열쇠의
 * 이름은 그 라이브러리가 짓는 것과 같다.
 */
export function forgetSession(): void {
  const deployment = import.meta.env.VITE_CONVEX_URL.replace(NOT_ALPHANUMERIC, "");
  for (const key of [JWT_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY]) {
    localStorage.removeItem(`${key}_${deployment}`);
  }
}
