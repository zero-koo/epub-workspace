/**
 * 책의 색이 될 수 있는 이름(ADR-0028). 값은 편집기의 `styles.css` 에 있다. `ink` 는 무채색 표지의 것이다.
 *
 * 저장된 책이 이 이름을 가진다. 이름을 빼거나 바꾸려면 먼저 그 이름이 적힌 책을 고쳐야 배포된다.
 */
export const BOOK_COLORS = [
  "rose",
  "plum",
  "violet",
  "indigo",
  "blue",
  "ocean",
  "teal",
  "moss",
  "cocoa",
  "ink",
] as const;

export type BookColor = (typeof BOOK_COLORS)[number];
