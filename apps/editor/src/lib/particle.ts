/** 받침이 있거나 받침이 있는 소리로 읽는 끝. 한글은 풀어 쓰면 받침이 맨 뒤에 온다. `ISBN` 은 「엔」으로 끝난다. */
const ENDS_WITH_CONSONANT = /[\u11a8-\u11c2013678lmn]$/iu;
const NOT_READ = /[^\p{L}\p{M}\p{N}]+$/u;

/** `word` 뒤에 올 조사. `particleAfter("봄밤", "을", "를")` 은 「을」이다. */
export const particleAfter = (word: string, afterConsonant: string, afterVowel: string): string =>
  ENDS_WITH_CONSONANT.test(word.normalize("NFD").replace(NOT_READ, ""))
    ? afterConsonant
    : afterVowel;

/** 책이나 챕터의 제목에 「을」이나 「를」을 붙인다. `『봄밤』을`, `『나무』를`. */
export const titleAsObject = (title: string): string =>
  `『${title}』${particleAfter(title, "을", "를")}`;
