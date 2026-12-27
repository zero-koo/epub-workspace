import { foldText } from "./foldedText.js";

/** 제목에 `query` 가 든 것. 순서는 그대로다. */
export function withTitle<Titled extends { title: string }>(
  chapters: readonly Titled[],
  query: string,
): Titled[] {
  const { text } = foldText(query.trim());
  return text === "" ? [] : chapters.filter(({ title }) => foldText(title).text.includes(text));
}
