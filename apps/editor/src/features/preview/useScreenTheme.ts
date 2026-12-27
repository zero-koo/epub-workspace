import { useSyncExternalStore } from "react";
import { currentTheme } from "../../theme.js";

const darkDevice = () => matchMedia("(prefers-color-scheme: dark)");

function subscribe(onChange: () => void): () => void {
  const device = darkDevice();
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  device.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    device.removeEventListener("change", onChange);
  };
}

function screenTheme(): "light" | "dark" {
  const chosen = currentTheme();
  if (chosen !== "system") {
    return chosen;
  }
  return darkDevice().matches ? "dark" : "light";
}

/** 지금 보이는 화면색. 고른 것이 없으면 기기 설정이다(docs/SCREENS.md §2.3). */
export const useScreenTheme = () => useSyncExternalStore(subscribe, screenTheme);
