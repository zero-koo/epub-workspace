import { endLeaving, forgetSession, leavingAuthor } from "../../auth/leaving.js";
import { idbDraftStore } from "./draftStore.js";

/** 도중에 닫힌 로그아웃을 마저 한다. 남은 로그인을 읽기 전에 부른다. */
export function finishLeaving(): void {
  const userId = leavingAuthor();
  if (userId === null) {
    return;
  }
  void forgetSession().then((isRewritten) => {
    if (isRewritten) {
      // 이 화면은 다른 탭이 적은 로그인을 이미 받았다.
      location.reload();
    }
  });
  // 지우지 못해도, 로그인을 아직 다 지우지 못했어도 표시는 없앤다. 남으면 다시 로그인해 쓴 원고를 지운다.
  idbDraftStore()
    .forget(userId)
    .catch(() => undefined)
    .finally(endLeaving);
}
