import { type RefObject, useLayoutEffect, useState } from "react";
import type { Heights } from "./lines.js";

/** Tailwind 의 간격 1 은 0.25rem 이다. 줄은 `h-9` 와 같다. */
const ROW_REM = 2.25;
const GAP_REM = 0.5;
const SCROLLS = /auto|scroll/u;

export interface Geometry {
  heights: Heights;
  /** 미는 상자의 맨 위에서 목록까지. 좁은 창의 서랍에서는 앞에 레일이 있다. */
  listTop: number;
  /** 위에 붙박이로 있는 머리의 높이. */
  headerHeight: number;
}

/** 목록을 미는 상자. 넓은 창에서는 챕터 목록의 칸, 좁은 창에서는 서랍의 몸통이다. */
export function scrollerOf(element: Element | null): HTMLElement | null {
  let box = element?.parentElement ?? null;
  while (box !== null && !SCROLLS.test(getComputedStyle(box).overflowY)) {
    box = box.parentElement;
  }
  return box;
}

/** 목록의 자리와 머리의 높이는 그릴 때마다 다시 잰다. 앞에 있는 것의 높이가 바뀌어도 줄의 자리가 맞는다. */
export function useGeometry(
  listRef: RefObject<HTMLElement | null>,
  headerRef: RefObject<HTMLElement | null>,
): Geometry {
  const [geometry, setGeometry] = useState<Geometry>(() => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    return { heights: { row: ROW_REM * rem, gap: GAP_REM * rem }, listTop: 0, headerHeight: 0 };
  });
  useLayoutEffect(() => {
    const [list, scroller] = [listRef.current, scrollerOf(listRef.current)];
    if (list === null || scroller === null) {
      return;
    }
    const listTop = Math.round(
      list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop,
    );
    const headerHeight = headerRef.current?.offsetHeight ?? 0;
    if (listTop !== geometry.listTop || headerHeight !== geometry.headerHeight) {
      setGeometry({ ...geometry, listTop, headerHeight });
    }
  });
  return geometry;
}
