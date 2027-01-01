import { draggable } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { Anchor } from "@epub/backend/convex/lib/outline.js";
import { Ellipsis } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { isComposing } from "../../lib/shortcuts.js";
import { IconButton } from "../../ui/button.js";
import { ContextMenu, Menu } from "../../ui/menu.js";
import { dragDataOf } from "./dragging.js";
import { keyOf, type Line } from "./lines.js";
import type { Step } from "./order.js";

const FOCUS_KEYS: Record<string, Step> = {
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "top",
  End: "bottom",
};
const MOVE_KEYS: Record<string, "up" | "down"> = { ArrowUp: "up", ArrowDown: "down" };

/** 줄의 자리와 초점. 챕터의 줄과 부의 줄이 같다. */
export interface LinePlace {
  line: Pick<Line, "position" | "count">;
  /** 목록의 맨 위에서 줄까지. */
  top: number;
  height: number;
  /** `Tab` 으로 들어오면 초점을 받는 줄. 목록에 하나다. */
  isTabStop: boolean;
  isDragged: boolean;
  onFocus: () => void;
  onBlur: (event: FocusEvent) => void;
}

/** 줄에 초점이 있을 때 키로 하는 일. */
export interface LineKeys {
  onFocusStep: (step: Step) => void;
  onMove: (step: "up" | "down") => void;
  onRename: () => void;
  /** ← 와 → . 접고 펴거나 부의 이름으로 간다. */
  onFold: (direction: "close" | "open") => void;
}

interface LineFrameProps {
  place: LinePlace;
  keys: LineKeys;
  anchor: Anchor;
  /** 부가 있는 책에서 챕터가 부 안이면 2, 나머지는 1 이다. */
  level: 1 | 2 | undefined;
  className: string;
  /** 오른쪽 버튼과 「더 보기」가 여는 메뉴. */
  items: ReactNode;
  children: (focusable: {
    onFocus: () => void;
    onBlur: (event: FocusEvent) => void;
    onKeyDown: (event: KeyboardEvent) => void;
    tabIndex: number;
  }) => ReactNode;
}

export function LineFrame({
  place,
  keys,
  anchor,
  level,
  className,
  items,
  children,
}: LineFrameProps) {
  const { line, top, height, isTabStop, isDragged, onFocus, onBlur } = place;
  const lineRef = useRef<HTMLLIElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const tabIndex = isTabStop ? 0 : -1;
  const key = keyOf(anchor);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `anchor` 는 그릴 때마다 새 객체이고 `key` 가 같으면 같다
  useEffect(() => {
    const element = lineRef.current;
    return element === null
      ? undefined
      : draggable({ element, getInitialData: () => dragDataOf(anchor) });
  }, [key]);

  const onKeyDown = (event: KeyboardEvent) => {
    const run = keyAction(event, keys, () => moreRef.current?.click());
    if (run !== undefined && !isComposing(event)) {
      event.preventDefault();
      run();
    }
  };

  return (
    <ContextMenu items={items}>
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: ARIA 1.2 의 listitem 은 `aria-level` 을 받는다 */}
      <li
        aria-level={level}
        aria-posinset={line.position + 1}
        aria-setsize={line.count}
        className={`group absolute right-2 top-0 flex items-center rounded-row focus-within:z-1 hover:bg-selected ${level === 2 ? "left-6" : "left-2"} ${isDragged ? "opacity-50" : ""} ${className}`}
        data-line={key}
        ref={lineRef}
        // biome-ignore lint/style/noInlineStyles: 보이는 줄만 그려 자리를 셈한다
        style={{ height, transform: `translateY(${top}px)` }}
      >
        {children({ onFocus, onBlur, onKeyDown, tabIndex })}
        <span className="shrink-0 opacity-0 focus-within:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
          <Menu
            align="end"
            trigger={
              <IconButton
                icon={Ellipsis}
                label="더 보기"
                onBlur={onBlur}
                onFocus={onFocus}
                ref={moreRef}
                tabIndex={tabIndex}
              />
            }
          >
            {items}
          </Menu>
        </span>
      </li>
    </ContextMenu>
  );
}

/** 줄에 초점이 있을 때의 키(docs/SCREENS.md §10). `Enter` 는 링크와 버튼이 한다. */
function keyAction(
  { key, altKey, ctrlKey, metaKey, shiftKey }: KeyboardEvent,
  { onFocusStep, onMove, onRename, onFold }: LineKeys,
  openMenu: () => void,
): (() => void) | undefined {
  if (ctrlKey || metaKey) {
    return;
  }
  if (shiftKey) {
    return key === "F10" && !altKey ? openMenu : undefined;
  }
  if (altKey) {
    const step = MOVE_KEYS[key];
    return step && (() => onMove(step));
  }
  switch (key) {
    case "F2":
      return onRename;
    case "ArrowLeft":
      return () => onFold("close");
    case "ArrowRight":
      return () => onFold("open");
    default: {
      const step = FOCUS_KEYS[key];
      return step && (() => onFocusStep(step));
    }
  }
}
