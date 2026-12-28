import { useState } from "react";

/** 지금까지 연 횟수. `key` 로 쓰면 창이 열 때마다 새로 시작하고, 닫히는 동안에는 보던 것이 남는다. */
export function useOpenings(open: boolean): number {
  const [count, setCount] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCount(count + 1);
    }
  }
  return count;
}
