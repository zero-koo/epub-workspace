import { useEffect, useEffectEvent } from "react";
import { WINDOW_SELECTOR } from "../ui/returnFocus.js";

/** 한글을 조합하는 중이다. Safari 는 조합을 끝내는 `Enter` 에서 `isComposing` 이 거짓이고 `keyCode` 만 229 다. */
export function isComposing(event: KeyboardEvent | { nativeEvent: KeyboardEvent }): boolean {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return native.isComposing || native.keyCode === 229;
}

const APPLE = /Mac|iPhone|iPad/u;
const isMac = (): boolean => APPLE.test(navigator.userAgent);

/** 한글 자판에서도 되도록 글자 대신 자리(`KeyboardEvent.code`)로 본다. */
const CODES = { s: "KeyS", f: "KeyF", "\\": "Backslash" };
type ShortcutKey = keyof typeof CODES;

/** Mac 은 `⌘`, 그 밖에는 `Ctrl`. */
function isShortcut(event: KeyboardEvent, code: string): boolean {
  const [hasModifier, hasOther] = isMac()
    ? [event.metaKey, event.ctrlKey]
    : [event.ctrlKey, event.metaKey];
  return hasModifier && !hasOther && !event.shiftKey && !event.altKey && event.code === code;
}

/**
 * 화면이 떠 있는 동안 듣는 단축키. `⌘` 나 `Ctrl` 과 함께 누르는 키만 적는다.
 *
 * 적은 키는 브라우저의 원래 동작을 막는다. 큰 창이 떠 있으면 뒤의 화면은 단축키를 듣지 않는다.
 */
export function useShortcuts(shortcuts: Partial<Record<ShortcutKey, () => void>>): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isComposing(event)) {
      return;
    }
    const key = (Object.keys(CODES) as ShortcutKey[]).find((name) =>
      isShortcut(event, CODES[name]),
    );
    const run = key && shortcuts[key];
    if (run === undefined) {
      return;
    }
    event.preventDefault();
    if (document.querySelector(WINDOW_SELECTOR) === null) {
      run();
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}

/** 화면에 적는 단축키. `⌘S`, Windows 에서는 `Ctrl+S`. */
export const shortcutLabel = (key: string): string =>
  isMac() ? `⌘${key}` : `Ctrl+${key.replace("⇧", "Shift+")}`;
