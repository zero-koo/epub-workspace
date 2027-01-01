import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Part } from "@epub/backend/convex/lib/outline.js";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { SaveStatus } from "../../contracts.js";
import { MenuItem, MenuSeparator, Submenu } from "../../ui/menu.js";
import { titleOf } from "./chapter.js";
import { LineFrame, type LineKeys, type LinePlace } from "./lineFrame.js";
import type { ChapterLine } from "./lines.js";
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

/** 챕터의 줄에서 고를 수 있는 일. */
export interface RowActions extends LineKeys {
  onMove: (step: Step) => void;
  /** 그 부의 끝으로, `null` 이면 지금 부의 바로 뒤로 옮긴다. */
  onMoveTo: (part: Part | null) => void;
  onStartPart: () => void;
  onDraft: () => void;
  onMerge: () => void;
  onHistory: () => void;
  onRemove: () => void;
}

export interface RowProps extends RowActions, LinePlace {
  projectId: Id<"projects">;
  line: ChapterLine;
  /** 책에 있는 부. */
  parts: readonly Part[];
  /** 줄을 가릴 수 있는 붙박이 머리의 높이. */
  headerHeight: number;
  /** 책의 첫 챕터라 합칠 앞 챕터가 없다. */
  isFirst: boolean;
  isCurrent: boolean;
  status: SaveStatus | undefined;
}

export function Row(props: RowProps) {
  const { projectId, line, parts, headerHeight, isCurrent, status } = props;
  const { chapter, within } = line;
  const level = within === null ? 1 : 2;
  return (
    <LineFrame
      anchor={{ chapterId: chapter._id }}
      className={isCurrent ? "bg-selected" : ""}
      items={<Items {...props} />}
      keys={props}
      level={parts.length === 0 ? undefined : level}
      place={props}
    >
      {(focusable) => (
        <Link
          {...focusable}
          aria-current={isCurrent ? "page" : undefined}
          className={`flex h-full min-w-0 flex-1 items-center gap-2 rounded-row px-2 ${isCurrent ? "font-semibold text-book" : ""}`}
          draggable={false}
          params={{ projectId, chapterId: chapter._id }}
          style={{ scrollMarginTop: headerHeight }}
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
      )}
    </LineFrame>
  );
}

function Mark({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`shrink-0 font-normal text-label ${className}`}>{children}</span>;
}

function Items({ line, parts, isFirst, ...actions }: RowProps) {
  const { onMove, onMoveTo, onStartPart, onRename, onDraft, onMerge, onHistory, onRemove } =
    actions;
  const { chapter, within, position, count } = line;
  const isTop = position === 0;
  const isBottom = position === count - 1;
  return (
    <>
      <MenuItem onSelect={onRename} shortcut="F2">
        이름 바꾸기
      </MenuItem>
      <MenuItem onSelect={onDraft}>
        {chapter.isDraft ? "초안 표시 지우기" : "초안으로 표시"}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        isDisabled={isTop && within === null}
        onSelect={() => onMove("up")}
        shortcut="Alt+↑"
      >
        위로 옮기기
      </MenuItem>
      <MenuItem
        isDisabled={isBottom && within === null}
        onSelect={() => onMove("down")}
        shortcut="Alt+↓"
      >
        아래로 옮기기
      </MenuItem>
      <MenuItem isDisabled={isTop} onSelect={() => onMove("top")}>
        맨 위로
      </MenuItem>
      <MenuItem isDisabled={isBottom} onSelect={() => onMove("bottom")}>
        맨 아래로
      </MenuItem>
      {parts.length > 0 && (
        <Submenu label="다른 부로 옮기기">
          {parts
            .filter(({ partId }) => partId !== within?.partId)
            .map((part) => (
              <MenuItem key={part.partId} onSelect={() => onMoveTo(part)}>
                {titleOf(part)}
              </MenuItem>
            ))}
          {within !== null && <MenuItem onSelect={() => onMoveTo(null)}>부 밖으로</MenuItem>}
        </Submenu>
      )}
      <MenuItem isDisabled={isTop && within !== null} onSelect={onStartPart}>
        여기부터 새 부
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
