import type { BookSession } from "../../contracts.js";

export interface RecoveryProps {
  book: BookSession;
}

/** 원고 위의 저장 충돌 배너와 복구 제안(docs/SCREENS.md §9.5, §9.6). */
export function Recovery(_props: RecoveryProps) {
  return null;
}

/** 서재 격자 위의 「저장하지 못한 글이 2개 있습니다」(docs/SCREENS.md §9.6). */
export function UnsavedNotice() {
  return null;
}

/** 서버에 가지 못한 이 작가의 글이 이 기기에 있는지. 로그아웃하기 전에 묻는다. */
export async function hasLocalDrafts(): Promise<boolean> {
  // 아직 이 기기에 남기는 글이 없다.
  return await Promise.resolve(false);
}

/** 이 기기에 남은 이 작가의 글을 모두 지운다. 로그아웃하기 전에 부른다. */
export async function forgetLocalDrafts(): Promise<void> {
  // 아직 이 기기에 남기는 글이 없다.
}
