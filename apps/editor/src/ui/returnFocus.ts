/** 창, 서랍, 메뉴를 닫을 때 초점이 갈 곳(docs/SCREENS.md §3.3). */

import { type RefCallback, type RefObject, useLayoutEffect, useRef } from "react";

/** 열려 있는 큰 창과 서랍에 붙는 표시. 단축키도 이것으로 뒤의 화면을 가린다. */
export const WINDOW_SELECTOR = "[data-window]:not([data-closed])";

const CONTROL = "button, a[href], input, textarea, select, [tabindex], [contenteditable=true]";
const FLEETING = "[role=menu], [role=listbox]";

/**
 * 작가가 마지막으로 쓴 것. 창을 여는 순간의 `activeElement` 로는 모자라다. Safari 는 누른 버튼에 초점을 주지 않고,
 * 메뉴에서 연 창은 메뉴가 사라져 메뉴를 연 버튼으로 돌아가야 한다.
 */
let lastControl: HTMLElement | null = null;

function remember({ target }: Event): void {
  if (target instanceof Element && target.closest(FLEETING) === null) {
    lastControl = target.closest<HTMLElement>(CONTROL) ?? lastControl;
  }
}

// 셸을 만들 때는 서버에서 읽힌다.
if (typeof document !== "undefined") {
  document.addEventListener("focusin", remember, true);
  document.addEventListener("pointerdown", remember, true);
}

/** 창마다 그것을 연 버튼. 창 둘이 함께 닫히면 거슬러 올라가 찾는다. */
const openers = new WeakMap<Element, RefObject<HTMLElement | null>>();

/** 닫히는 중이거나 이미 없어진 창 안에 있으면 그 창. */
function closedWindowAround(element: Element): Element | null {
  const around = element.closest("[data-window]");
  return around !== null && (!around.isConnected || around.matches("[data-closed]"))
    ? around
    : null;
}

/** 창을 연 버튼. 그 버튼이 함께 닫히는 창 안에 있으면 그 창을 연 버튼이다. */
function remainingOpener(opener: HTMLElement | null): HTMLElement | null {
  const closed = opener === null ? null : closedWindowAround(opener);
  return closed === null ? opener : remainingOpener(openers.get(closed)?.current ?? null);
}

interface ReturnFocus {
  popupRef: RefCallback<HTMLElement>;
  /** 초점이 갈 요소. `false` 면 옮기지 않는다. */
  finalFocus: () => HTMLElement | false;
}

/** 연 버튼으로 돌아가고, 그 버튼이 없어졌으면 화면의 제목으로 간다. 이미 다른 곳으로 옮겼으면 그대로 둔다. */
export function useReturnFocus(open: boolean): ReturnFocus {
  const opener = useRef<HTMLElement | null>(null);
  // 닫을 때는 이미 화면에서 빠졌을 수 있어 `null` 로 되돌리지 않는다.
  const popup = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (open) {
      opener.current = lastControl;
    }
  }, [open]);

  return {
    popupRef: (element) => {
      popup.current = element ?? popup.current;
      if (element !== null) {
        openers.set(element, opener);
      }
    },
    finalFocus: () => {
      const active = document.activeElement;
      const hasMoved =
        active !== null &&
        active !== document.body &&
        !popup.current?.contains(active) &&
        closedWindowAround(active) === null;
      if (hasMoved) {
        return false;
      }
      const target = remainingOpener(opener.current);
      return target?.checkVisibility() ? target : titleBehind(popup.current);
    },
  };
}

/** 뒤에 남는 창의 제목, 창이 없으면 화면의 제목. */
function titleBehind(popup: HTMLElement | null): HTMLElement | false {
  const behind = [...document.querySelectorAll<HTMLElement>(WINDOW_SELECTOR)]
    .filter((element) => element !== popup)
    .at(-1);
  const title = behind?.querySelector<HTMLElement>("h2") ?? document.querySelector("h1");
  if (title === null) {
    return false;
  }
  if (!title.hasAttribute("tabindex")) {
    title.tabIndex = -1;
  }
  return title;
}
