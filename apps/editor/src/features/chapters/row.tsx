import { draggable } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import type { SaveStatus } from "../../contracts.js";
import { isComposing } from "../../lib/shortcuts.js";
import { IconButton } from "../../ui/button.js";
import { ContextMenu, Menu, MenuItem, MenuSeparator } from "../../ui/menu.js";
import { type Chapter, titleOf } from "./chapter.js";
import { dragDataOf } from "./dragging.js";
import type { Step } from "./order.js";

/** 서버에 아직 없는 글이 있는 상태. 오프라인도 그렇다. */
const IS_UNSAVED: Record<SaveStatus["kind"], boolean> = {
  saved: false,
  saving: false,
  offline: true,
  retrying: true,
  stale: true,
  rejected: true,
};

const FOCUS_KEYS: Record<string, Step> = {
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "top",
  End: "bottom",
};
const MOVE_KEYS: Record<string, Step> = { ArrowUp: "up", ArrowDown: "down" };

/** 줄에서 고를 수 있는 일. */
export interface RowActions {
  onFocusStep: (step: Step) => void;
  onMove: (step: Step) => void;
  onRename: () => void;
  onDraft: () => void;
  onMerge: () => void;
  onHistory: () => void;
  onRemove: () => void;
}

export interface RowProps extends RowActions {
  onFocus: () => void;
  onBlur: (event: FocusEvent) => void;
  projectId: Id<"projects">;
  chapter: Chapter;
  index: number;
  count: number;
  /** 목록의 맨 위에서 줄까지. */
  top: number;
  height: number;
  /** 줄을 가릴 수 있는 붙박이 머리의 높이. */
  headerHeight: number;
  isCurrent: boolean;
  /** `Tab` 으로 들어오면 초점을 받는 줄. 목록에 하나다. */
  isTabStop: boolean;
  isDragged: boolean;
  status: SaveStatus | undefined;
}

export function Row({
  projectId,
  chapter,
  index,
  count,
  top,
  height,
  headerHeight,
  isCurrent,
  isTabStop,
  isDragged,
  status,
  onFocus,
  onBlur,
  ...actions
}: RowProps) {
  const rowRef = useRef<HTMLLIElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const tabIndex = isTabStop ? 0 : -1;

  useEffect(() => {
    const element = rowRef.current;
    return element === null
      ? undefined
      : draggable({ element, getInitialData: () => dragDataOf(chapter._id) });
  }, [chapter._id]);

  const onKeyDown = (event: KeyboardEvent) => {
    const run = keyAction(event, actions, () => moreRef.current?.click());
    if (run !== undefined && !isComposing(event)) {
      event.preventDefault();
      run();
    }
  };

  const items = <Items actions={actions} chapter={chapter} count={count} index={index} />;
  return (
    <ContextMenu items={items}>
      <li
        aria-posinset={index + 1}
        aria-setsize={count}
        className={`group absolute inset-x-2 top-0 flex items-center rounded-row focus-within:z-1 hover:bg-selected ${isCurrent ? "bg-selected" : ""} ${isDragged ? "opacity-50" : ""}`}
        ref={rowRef}
        // biome-ignore lint/style/noInlineStyles: 보이는 줄만 그려 자리를 셈한다
        style={{ height, transform: `translateY(${top}px)` }}
      >
        <Link
          aria-current={isCurrent ? "page" : undefined}
          className={`flex h-full min-w-0 flex-1 items-center gap-2 rounded-row px-2 ${isCurrent ? "font-semibold text-book" : ""}`}
          draggable={false}
          onBlur={onBlur}
          onFocus={onFocus}
          onKeyDown={onKeyDown}
          params={{ projectId, chapterId: chapter._id }}
          style={{ scrollMarginTop: headerHeight }}
          tabIndex={tabIndex}
          to="/books/$projectId/chapters/$chapterId"
        >
          <span className={`min-w-0 flex-1 truncate ${chapter.title === "" ? "text-muted" : ""}`}>
            {titleOf(chapter)}
          </span>
          {chapter.isDraft ? <Mark className="text-muted">초안</Mark> : null}
          {status !== undefined && IS_UNSAVED[status.kind] ? (
            <Mark className="text-danger">저장 안 됨</Mark>
          ) : null}
        </Link>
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

function Mark({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`shrink-0 font-normal text-label ${className}`}>{children}</span>;
}

/** 줄에 초점이 있을 때의 키(docs/SCREENS.md §10). `Enter` 는 링크가 한다. */
function keyAction(
  { key, altKey, ctrlKey, metaKey, shiftKey }: KeyboardEvent,
  { onFocusStep, onMove, onRename }: RowActions,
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
  const step = FOCUS_KEYS[key];
  return key === "F2" ? onRename : step && (() => onFocusStep(step));
}

interface ItemsProps {
  chapter: Chapter;
  index: number;
  count: number;
  actions: RowActions;
}

function Items({ chapter, index, count, actions }: ItemsProps) {
  const { onMove, onRename, onDraft, onMerge, onHistory, onRemove } = actions;
  const isFirst = index === 0;
  const isLast = index === count - 1;
  return (
    <>
      <MenuItem onSelect={onRename} shortcut="F2">
        이름 바꾸기
      </MenuItem>
      <MenuItem onSelect={onDraft}>
        {chapter.isDraft ? "초안 표시 지우기" : "초안으로 표시"}
      </MenuItem>
      <MenuSeparator />
      <MenuItem isDisabled={isFirst} onSelect={() => onMove("up")} shortcut="Alt+↑">
        위로 옮기기
      </MenuItem>
      <MenuItem isDisabled={isLast} onSelect={() => onMove("down")} shortcut="Alt+↓">
        아래로 옮기기
      </MenuItem>
      <MenuItem isDisabled={isFirst} onSelect={() => onMove("top")}>
        맨 위로
      </MenuItem>
      <MenuItem isDisabled={isLast} onSelect={() => onMove("bottom")}>
        맨 아래로
      </MenuItem>
      <MenuItem isDisabled={isFirst} onSelect={onMerge}>
        앞 챕터에 합치기
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={onHistory}>버전 기록</MenuItem>
      <MenuItem isDanger={true} onSelect={onRemove}>
        지우기
      </MenuItem>
    </>
  );
}
