import { type RefObject, useLayoutEffect, useRef } from "react";

/** 기다린 뒤에 창이 아직 열려 있는지 본다. 부모도 창을 닫고, 그 자리에 다른 창을 연다. */
export function useIsShown(open: boolean): RefObject<boolean> {
  const isShown = useRef(open);
  useLayoutEffect(() => {
    isShown.current = open;
    return () => {
      isShown.current = false;
    };
  }, [open]);
  return isShown;
}
