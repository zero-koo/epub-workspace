/** 받침이 있거나 받침이 있는 소리로 읽는 끝. 한글은 풀어 쓰면 받침이 맨 뒤에 온다. */
const ENDS_WITH_CONSONANT = /[\u11a8-\u11c2013678lmn]$/iu;
const NOT_READ = /[^\p{L}\p{M}\p{N}]+$/u;

/** 책 제목에 「을」이나 「를」을 붙인다. `『봄밤』을`, `『나무』를`. */
export const titleAsObject = (title: string): string => {
  const read = title.normalize("NFD").replace(NOT_READ, "");
  return `『${title}』${ENDS_WITH_CONSONANT.test(read) ? "을" : "를"}`;
};
