import { type RefObject, useLayoutEffect, useRef } from "react";

/** 목록에서 초점이 있던 줄이 사라지면 화면의 제목으로 옮긴다(docs/SCREENS.md §3.3). */
export function useFocusAfterRemoval(
  count: number | undefined,
): RefObject<HTMLHeadingElement | null> {
  const title = useRef<HTMLHeadingElement>(null);
  const before = useRef(count);
  useLayoutEffect(() => {
    const isRemoved = (count ?? 0) < (before.current ?? 0);
    before.current = count;
    if (isRemoved && document.activeElement === document.body) {
      title.current?.focus({ preventScroll: true });
    }
  }, [count]);
  return title;
}
