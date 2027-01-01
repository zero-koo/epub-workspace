import { ChevronRight } from "lucide-react";
import { formatCount } from "../../lib/format.js";
import { MenuItem, MenuSeparator } from "../../ui/menu.js";
import { titleOf } from "./chapter.js";
import { LineFrame, type LineKeys, type LinePlace } from "./lineFrame.js";
import type { PartLine } from "./lines.js";

export interface PartRowProps extends LineKeys, LinePlace {
  line: PartLine;
  headerHeight: number;
  /** 끄는 챕터를 놓으면 이 부에 들어간다. */
  isTarget: boolean;
  onToggle: () => void;
  onCreate: () => void;
  onRemove: () => void;
}

/** 부의 이름. 누르면 접고 편다. */
export function PartRow(props: PartRowProps) {
  const { line, headerHeight, isTarget, onToggle, onRename, onCreate, onMove, onRemove } = props;
  const { part, isOpen, position, count } = line;
  const chapters = formatCount(part.chapterIds.length);
  return (
    <LineFrame
      anchor={part}
      className={isTarget ? "bg-selected outline-2 outline-focus" : ""}
      items={
        <>
          <MenuItem onSelect={onRename} shortcut="F2">
            이름 바꾸기
          </MenuItem>
          <MenuItem onSelect={onCreate}>이 부에 새 챕터</MenuItem>
          <MenuSeparator />
          <MenuItem isDisabled={position === 0} onSelect={() => onMove("up")} shortcut="Alt+↑">
            위로 옮기기
          </MenuItem>
          <MenuItem
            isDisabled={position === count - 1}
            onSelect={() => onMove("down")}
            shortcut="Alt+↓"
          >
            아래로 옮기기
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={onRemove}>부 없애기</MenuItem>
        </>
      }
      keys={props}
      level={1}
      place={props}
    >
      {(focusable) => (
        <button
          {...focusable}
          aria-expanded={isOpen}
          className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-row px-2 text-left font-semibold"
          onClick={onToggle}
          // biome-ignore lint/style/noInlineStyles: 붙박이 머리의 높이는 재어서 안다
          style={{ scrollMarginTop: headerHeight }}
          type="button"
        >
          <ChevronRight
            aria-hidden={true}
            className={`-ml-1 shrink-0 ${isOpen ? "rotate-90" : ""}`}
            size={14}
          />
          <span className={`min-w-0 flex-1 truncate ${part.title === "" ? "text-muted" : ""}`}>
            {titleOf(part)}
          </span>
          <span className="shrink-0 font-normal text-label text-muted">
            <span className="sr-only">챕터 </span>
            {chapters}
            <span className="sr-only">개</span>
          </span>
        </button>
      )}
    </LineFrame>
  );
}
