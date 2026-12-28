import { type ChapterDoc, normalize } from "@epub/chapter";

export interface RestoreQuestion {
  /** 이 기기에 남은 글. */
  localDoc: ChapterDoc | null;
  /** 그 글이 바탕으로 삼은 버전. 한 번도 저장되지 않았으면 `null` 이다. */
  localVersion: number | null;
  localTs: number | null;
  /** 서버의 글. 챕터가 없으면 `null` 이다. */
  serverDoc: ChapterDoc | null;
  serverVersion: number | null;
}

/**
 * 되살릴지 물어야 하는지(docs/ARCHITECTURE.md §9.2 의 결정표). 표의 어느 줄에서도 버전과 시각은 답을 바꾸지 않는다. 버전은
 * 무엇이라고 묻는지만 바꾼다(`offers.ts`).
 */
export const shouldOfferRestore = ({ localDoc, serverDoc }: RestoreQuestion): boolean =>
  localDoc !== null && (serverDoc === null || !isSameDoc(localDoc, serverDoc));

export const isSameDoc = (a: ChapterDoc, b: ChapterDoc): boolean =>
  JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
