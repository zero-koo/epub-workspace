/** 가져오기 경고(docs/ARCHITECTURE.md §7.2). 작업자에게서 코드와 자리만 받고 문구는 여기서 만든다. 원고 글자가 들어올 길이 없다. */

import { type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";
import type { Doc } from "../_generated/dataModel.js";
import type { importWarningValidator } from "../schema.js";

type StoredWarning = Infer<typeof importWarningValidator>;

/** docs/ARCHITECTURE.md §5.1 */
const MAX_WARNINGS = 500;
const MAX_LOCATION_CHARACTERS = 150;

/** 앞의 것은 `@epub/epub` 의 `BookWarningCode` 와 같다. 빠뜨리면 imports.test.ts 의 타입 검사가 막는다. */
const MESSAGES = {
  "script-removed": "스크립트를 뺐습니다",
  "media-removed": "소리, 영상, 끼워 넣은 문서를 뺐습니다",
  "image-removed": "가져올 수 없는 이미지를 빼고 대체 텍스트를 남겼습니다",
  "drawing-removed": "그림을 빼고 그 안의 글과 이미지를 남겼습니다",
  "link-removed": "책 안을 가리키거나 쓸 수 없는 링크를 뺐습니다",
  "footnote-removed": "각주를 찾을 수 없는 참조 표시를 보통 글자로 바꿨습니다",
  "table-lowered": "표를 문단으로 풀었습니다",
  "structure-lowered": "지원하지 않는 구조를 문단으로 바꿨습니다",
  "formatting-removed": "지원하지 않는 글자 서식을 뺐습니다",
  "chapter-broken": "읽을 수 없는 챕터라 빈 챕터로 두었습니다",
  "chapter-too-large": "너무 큰 챕터라 빈 챕터로 두었습니다",
  "text-damaged": "읽을 수 없는 글자를 다른 기호로 바꿨습니다",
  "media-overlay-removed": "낭독을 뺐습니다",
  "fixed-layout-removed": "고정된 쪽 배치를 화면에 맞춰 흐르게 바꿨습니다",
  "page-direction-removed": "오른쪽에서 왼쪽으로 넘기는 방향을 뺐습니다",
  "chapter-missing": "책에 파일이 없는 챕터를 뺐습니다",
  "document-skipped": "읽는 순서를 알 수 없는 문서를 뺐습니다",
  "asset-skipped": "가져올 수 없는 이미지나 폰트를 뺐습니다",
  "language-unknown": "책의 언어를 알 수 없습니다",
  "toc-unusable": "목차를 읽을 수 없어 챕터 제목으로 만듭니다",
  "toc-link-broken": "갈 곳이 없는 목차 항목을 정리했습니다",
  "toc-too-large": "목차가 너무 커서 챕터 제목으로 만듭니다",
  "cover-skipped": "표지로 쓸 수 없는 이미지라 표지를 비웠습니다",
  "book-field-shortened": "책 정보가 너무 길어 줄였습니다",
  "chapter-title-shortened": "챕터 제목이 너무 길어 줄였습니다",
};
export type ImportWarningCode = keyof typeof MESSAGES;

const isCode = (code: string): code is ImportWarningCode => Object.hasOwn(MESSAGES, code);

/** 행에 이미 적힌 경고의 코드. 행에는 문구만 있어 저마다 한 번으로 센다. */
export const storedCodes = ({
  warnings,
}: Pick<Doc<"imports">, "warnings">): { code: ImportWarningCode; count: number }[] =>
  warnings.flatMap(({ code }) => (isCode(code) ? [{ code, count: 1 }] : []));

/** 작업자가 알리는 경고. `chapter` 는 0 부터 세는 챕터 번호, `path` 는 챕터 문서 안의 자리다. */
export const reportedWarningValidator = v.object({
  code: literals(...(Object.keys(MESSAGES) as ImportWarningCode[])),
  chapter: v.optional(v.number()),
  path: v.optional(v.array(v.number())),
  count: v.number(),
});

export const importWarning = (
  code: ImportWarningCode,
  { count = 1, ...place }: Pick<StoredWarning, "chapterId" | "location"> & { count?: number } = {},
): StoredWarning => ({
  code,
  message: count > 1 ? `${MESSAGES[code]} (${count}번)` : MESSAGES[code],
  ...place,
});

export const locationOf = (path: readonly number[]): string =>
  path.join(".").slice(0, MAX_LOCATION_CHARACTERS);

/** `added` 를 행의 경고 앞에 더한다. 넘치면 뒤에서부터 빼고 센다. */
export function withWarnings(
  { warnings, omittedWarnings }: Pick<Doc<"imports">, "warnings" | "omittedWarnings">,
  added: readonly StoredWarning[],
  omitted = 0,
): Pick<Doc<"imports">, "warnings" | "omittedWarnings"> {
  const all = [...added, ...warnings];
  return {
    warnings: all.slice(0, MAX_WARNINGS),
    omittedWarnings: omittedWarnings + omitted + Math.max(all.length - MAX_WARNINGS, 0),
  };
}
