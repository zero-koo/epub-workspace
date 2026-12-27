import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * 초점을 갖고 있던 것이 사라지면 화면의 제목으로 옮긴다(docs/SCREENS.md §3.3). 목록의 줄이 없어졌을 때와, 「다시 시도」로
 * 화면을 새로 만들었을 때(`isRetry`)다.
 */
export function useTitleFocus(
  count: number | undefined,
  isRetry: boolean,
): RefObject<HTMLHeadingElement | null> {
  const title = useRef<HTMLHeadingElement>(null);
  const before = useRef(isRetry ? Number.POSITIVE_INFINITY : 0);
  useLayoutEffect(() => {
    const now = count ?? 0;
    const isRemoved = now < before.current;
    before.current = now;
    if (isRemoved && document.activeElement === document.body) {
      title.current?.focus({ preventScroll: true });
    }
  }, [count]);
  return title;
}
