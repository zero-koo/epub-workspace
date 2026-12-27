import { useSyncExternalStore } from "react";

/** 창의 폭에 따른 배치(docs/SCREENS.md §3.6). */
export type Layout = "narrow" | "medium" | "wide";

const MEDIUM = "(min-width: 768px)";
const WIDE = "(min-width: 1280px)";

function subscribe(listener: () => void): () => void {
  const queries = [MEDIUM, WIDE].map((query) => matchMedia(query));
  for (const query of queries) {
    query.addEventListener("change", listener);
  }
  return () => {
    for (const query of queries) {
      query.removeEventListener("change", listener);
    }
  };
}

function current(): Layout {
  if (matchMedia(WIDE).matches) {
    return "wide";
  }
  return matchMedia(MEDIUM).matches ? "medium" : "narrow";
}

export const useLayout = (): Layout => useSyncExternalStore(subscribe, current, () => "wide");
