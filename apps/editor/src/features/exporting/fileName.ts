const MAX_CHARACTERS = 120;
/** 운영체제가 파일 이름에 받지 않는 글자와 제어 문자. */
const FORBIDDEN = /[\\/:*?"<>|\p{Cc}]/gu;

/** 책 제목으로 지은 파일 이름(docs/SCREENS.md §13.2). */
export function epubFileName(title: string): string {
  const allowed = [...title.replace(FORBIDDEN, "").trim()];
  const name = allowed.slice(0, MAX_CHARACTERS).join("").trim();
  return `${name === "" ? "책" : name}.epub`;
}
