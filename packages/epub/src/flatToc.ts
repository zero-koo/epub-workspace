import type { BookTocEntry } from "./book.js";

/**
 * 목차 항목을 읽는 순서대로 늘어놓은 것. `Book.toc` 는 100단계까지 겹치는데 Convex 의 인자와 문서는 16단계까지라, 백엔드와
 * 주고받을 때 이 모양을 쓴다.
 */
export interface FlatTocEntry {
  title: string;
  /** 맨 위가 0 이다. 바로 앞 항목보다 한 단계까지만 깊어진다. */
  depth: number;
  /** `Book.chapters` 의 번호. 묶는 제목에는 없다. */
  chapter?: number;
}

export function flattenToc(toc: readonly BookTocEntry[], depth = 0): FlatTocEntry[] {
  return toc.flatMap(({ children, ...entry }) => [
    { ...entry, depth },
    ...flattenToc(children, depth + 1),
  ]);
}

export function nestToc(entries: readonly FlatTocEntry[]): BookTocEntry[] {
  const top: BookTocEntry[] = [];
  /** `levels[depth]` 는 다음에 올 `depth` 단계 항목이 들어갈 곳이다. */
  const levels = [top];
  for (const { depth, ...entry } of entries) {
    const children: BookTocEntry[] = [];
    levels[depth]?.push({ ...entry, children });
    levels.splice(depth + 1, Number.POSITIVE_INFINITY, children);
  }
  return top;
}
