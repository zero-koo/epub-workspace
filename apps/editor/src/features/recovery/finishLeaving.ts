import { endLeaving, forgetSession, leavingAuthor } from "../../auth/leaving.js";
import { idbDraftStore } from "./draftStore.js";

/** 원고를 지우는 도중에 닫힌 로그아웃을 마저 한다. 남은 로그인을 읽기 전에 부른다. */
export function finishLeaving(): void {
  const userId = leavingAuthor();
  if (userId === null) {
    return;
  }
  forgetSession();
  // 지우지 못해도 표시는 없앤다. 남겨 두면 다시 로그인할 수 없다.
  idbDraftStore()
    .forget(userId)
    .catch(() => undefined)
    .finally(endLeaving);
}
