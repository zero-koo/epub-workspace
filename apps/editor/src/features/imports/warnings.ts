/** 보고서에서 경고를 묶는 법(docs/SCREENS.md §8). */

import type { ImportView } from "@epub/backend/convex/imports.js";
import type { ImportWarningCode } from "@epub/backend/convex/lib/importWarnings.js";

export type Warning = ImportView["warnings"][number];

/**
 * 묶음의 제목. 적은 차례가 화면의 차례이고, 잃은 것이 많은 것부터다. 서버의 문구에는 횟수가 섞여 있어 따로 갖는다.
 *
 * 서버의 코드가 여기 없으면 타입 검사가 실패한다.
 */
const TITLES: Record<ImportWarningCode, string> = {
  // 읽지 못한 챕터
  "chapter-broken": "읽을 수 없어 비워 둔 챕터",
  "chapter-too-large": "너무 커서 비워 둔 챕터",
  "chapter-missing": "책에 파일이 없어 뺀 챕터",
  "document-skipped": "읽는 순서를 알 수 없어 뺀 문서",
  // 뺀 이미지
  "image-removed": "뺀 이미지",
  "asset-skipped": "가져올 수 없는 이미지와 폰트",
  "drawing-removed": "글과 이미지만 남긴 그림",
  "cover-skipped": "비워 둔 표지",
  // 뺀 글과 구조
  "text-damaged": "다른 기호로 바꾼 글자",
  "media-removed": "뺀 소리, 영상, 끼워 넣은 문서",
  "media-overlay-removed": "뺀 낭독",
  "script-removed": "뺀 스크립트",
  "footnote-removed": "보통 글자로 바꾼 각주 표시",
  "link-removed": "뺀 링크",
  "table-lowered": "문단으로 푼 표",
  "structure-lowered": "문단으로 바꾼 구조",
  "fixed-layout-removed": "화면에 맞춰 흐르게 바꾼 쪽 배치",
  "page-direction-removed": "뺀 넘기는 방향",
  // 서식
  "formatting-removed": "뺀 글자 서식",
  // 책 정보
  "chapter-title-shortened": "줄인 챕터 제목",
  "book-field-shortened": "줄인 책 정보",
  "language-unknown": "알 수 없는 책의 언어",
  "toc-unusable": "읽을 수 없는 목차",
  "toc-too-large": "너무 큰 목차",
  "toc-link-broken": "정리한 목차 항목",
};
const OTHERS = "그 밖에 바뀐 것";

/** 책 정보 서랍에서 고칠 수 있는 것. 목차의 묶음은 챕터 목록에서 고친다. */
const IN_BOOK_INFO: ReadonlySet<string> = new Set<ImportWarningCode>([
  "cover-skipped",
  "book-field-shortened",
  "language-unknown",
]);

export const isInBookInfo = ({ code }: Pick<Warning, "code">): boolean => IN_BOOK_INFO.has(code);

export interface WarningGroup {
  title: string;
  warnings: Warning[];
}

const isKnown = (code: string): boolean => Object.hasOwn(TITLES, code);

/** 모르는 코드는 맨 뒤에 한데 묶는다. */
export function groupWarnings(warnings: readonly Warning[]): WarningGroup[] {
  return [
    ...Object.entries(TITLES).map(([code, title]) => ({
      title,
      warnings: warnings.filter((warning) => warning.code === code),
    })),
    { title: OTHERS, warnings: warnings.filter(({ code }) => !isKnown(code)) },
  ].filter((group) => group.warnings.length > 0);
}
