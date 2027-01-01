import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type Anchor,
  endOfPart,
  isPart,
  type Outline,
  type Part,
  type Place,
} from "@epub/backend/convex/lib/outline.js";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BookSession } from "../../contracts.js";
import { useCollapsedParts } from "../../lib/settings.js";
import type { ChapterActions } from "./actions.js";
import type { Chapter } from "./chapter.js";
import { useLineDrop } from "./dragging.js";
import type { LinePlace } from "./lineFrame.js";
import {
  type ChapterLine,
  gapAbove,
  isPartLine,
  keyOf,
  type Line,
  linesOf,
  type PartLine,
  topsOf,
} from "./lines.js";
import { chapterStep, partStep, type Step, stepFrom } from "./order.js";
import { PartRow } from "./partRow.js";
import type { Question } from "./questions.js";
import { Row } from "./row.js";
import { scrollerOf, useGeometry } from "./scroller.js";

const OVERSCAN = 8;

export interface RowsProps {
  book: BookSession;
  chapters: Chapter[];
  outline: Outline;
  currentId: Id<"chapters"> | null;
  actions: ChapterActions;
  onAsk: (question: Question) => void;
  /** 챕터부터 새 부로 묶는다. */
  onStartPart: (from: Chapter) => void;
  /** 방금 만든 부. 보이는 곳까지 민다. */
  madePartId: string | null;
  /** 끌어 놓을 수 있는 자리. */
  areaRef: RefObject<HTMLElement | null>;
  /** 목록 위에 붙박이로 있는 머리. */
  headerRef: RefObject<HTMLElement | null>;
}

/** 보이는 줄만 그린다. 초점이 있는 줄과 끄는 줄은 밀려나도 남긴다. */
export function Rows({
  book,
  chapters,
  outline,
  currentId,
  actions,
  onAsk,
  onStartPart,
  madePartId,
  areaRef,
  headerRef,
}: RowsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  /** 초점이 있는 줄. 초점이 목록을 떠나면 `null` 이고, 다시 들어오면 지금 챕터부터다. */
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  /** 그린 뒤에 초점을 줄 줄. */
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useCollapsedParts(book.projectId);
  const { heights, listTop, headerHeight } = useGeometry(listRef, headerRef);
  const parts = useMemo(() => outline.filter(isPart), [outline]);
  const lines = useMemo(
    () => linesOf({ outline, chapters, collapsed, currentId }),
    [outline, chapters, collapsed, currentId],
  );
  const tops = useMemo(() => topsOf(lines, heights), [lines, heights]);
  const drag = useLineDrop(areaRef, listRef, {
    ...{ outline, lines, tops },
    onMove: actions.move,
    onMovePart: actions.movePart,
  });

  const indexOf = (key: string | null) => lines.findIndex((line) => line.key === key);
  const currentIndex = indexOf(currentId);
  const draggedIndex = indexOf(drag?.key ?? null);
  const tabStop = [indexOf(focusedKey), currentIndex, 0].find((index) => index !== -1) ?? 0;

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollerOf(listRef.current),
    estimateSize: (index) => heights.row + gapAbove(lines, index, heights),
    getItemKey: (index) => lines[index]?.key ?? index,
    overscan: OVERSCAN,
    scrollMargin: listTop,
    scrollPaddingStart: headerHeight,
    rangeExtractor: (range) => {
      const kept = [tabStop, ...(draggedIndex === -1 ? [] : [draggedIndex])];
      return [...new Set([...defaultRangeExtractor(range), ...kept])].sort((a, b) => a - b);
    },
  });

  const show = useEffectEvent((key: string | null) => {
    const index = indexOf(key);
    if (index !== -1) {
      virtualizer.scrollToIndex(index);
    }
  });
  const isPlaced = listTop > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 챕터를 열 때만 민다. 순서만 바뀌었을 때 밀면 보던 자리를 잃는다
  useEffect(() => show(currentId), [currentId, isPlaced]);
  const madeKey = madePartId === null ? null : keyOf({ partId: madePartId });
  const isMade = madeKey !== null && indexOf(madeKey) !== -1;
  useEffect(() => {
    if (isMade) {
      show(madeKey);
    }
  }, [madeKey, isMade]);

  const isPendingShown = pendingKey !== null && indexOf(pendingKey) !== -1;
  // 그리지 않은 줄에는 초점을 줄 수 없다. 그린 뒤에 준다.
  useLayoutEffect(() => {
    if (isPendingShown) {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-line="${pendingKey}"] :is(a, button)`)
        ?.focus({ preventScroll: true });
      show(pendingKey);
      setPendingKey(null);
    }
  }, [pendingKey, isPendingShown]);
  const focusLine = (key: string | undefined) => {
    setFocusedKey(key ?? null);
    setPendingKey(key ?? null);
  };

  const toggle = (partId: string, isOpen: boolean) => {
    const kept = parts.filter((part) =>
      part.partId === partId ? !isOpen : collapsed.has(part.partId),
    );
    setCollapsed(kept.map((part) => part.partId));
  };
  /** 메뉴와 키보드로 옮긴 챕터는 접힌 부에 들어가도 보여야 초점을 잃지 않는다. */
  const moveTo = ({ chapter }: ChapterLine, place: Place | null) => {
    if (place === null) {
      return;
    }
    if (place.partId !== null && collapsed.has(place.partId)) {
      toggle(place.partId, true);
    }
    actions.move(chapter._id, place);
    follow(chapter._id);
  };
  /** 메뉴가 닫히며 초점이 돌아올 때까지 멀리 간 줄을 남기고, 그 줄이 보이게 민다. */
  const follow = (key: string) => {
    setFocusedKey(key);
    setFollowed({ key });
  };
  const [followed, setFollowed] = useState<{ key: string } | null>(null);
  useEffect(() => {
    if (followed !== null) {
      show(followed.key);
    }
  }, [followed]);

  /** 합친 줄은 없어진다. 그 사이 원고나 다른 칸에서 쓰고 있지 않으면 앞 챕터로 간다. */
  const merge = async (chapter: Chapter) => {
    const previous = chapters[chapters.indexOf(chapter) - 1];
    const isMerged = await actions.merge(chapter);
    if (isMerged && !document.activeElement?.matches("input, textarea, [contenteditable=true]")) {
      const part = parts.find(({ partId, chapterIds }) =>
        previous ? collapsed.has(partId) && chapterIds.includes(previous._id) : false,
      );
      focusLine(part && previous?._id !== currentId ? keyOf(part) : previous?._id);
    }
  };
  const focusStep = (index: number, step: Step) =>
    focusLine(lines[stepFrom(index, step, lines.length)]?.key);

  const placeOf = (line: Line, index: number): Omit<LinePlace, "line"> => {
    const top = tops[index] ?? 0;
    return {
      top: top + gapAbove(lines, index, heights),
      height: heights.row,
      isDragged: index === draggedIndex,
      isTabStop: index === tabStop,
      onBlur: ({ relatedTarget }) => {
        if (!listRef.current?.contains(relatedTarget)) {
          setFocusedKey(null);
        }
      },
      onFocus: () => setFocusedKey(line.key),
    };
  };
  const partRow = (line: PartLine, index: number) => {
    const { part, isOpen } = line;
    const { partId } = part;
    const moveBehind = (after: Anchor | null | undefined) => {
      if (after !== undefined) {
        actions.movePart(partId, after);
        follow(line.key);
      }
    };
    return (
      <PartRow
        {...placeOf(line, index)}
        headerHeight={headerHeight}
        isTarget={drag?.mark?.kind === "part" && drag.mark.partId === partId}
        key={line.key}
        line={line}
        onCreate={() => void actions.create(partId)}
        onFocusStep={(step) => focusStep(index, step)}
        onFold={(direction) => toggle(partId, direction === "open")}
        onMove={(step) => moveBehind(partStep(outline, partId, step))}
        onRemove={() => {
          focusLine(part.chapterIds[0] ?? (lines[index + 1] ?? lines[index - 1])?.key);
          actions.removePart(part);
        }}
        onRename={() => onAsk({ kind: "renamePart", part })}
        onToggle={() => toggle(partId, !isOpen)}
      />
    );
  };
  const chapterRow = (line: ChapterLine, index: number) => {
    const { chapter, within } = line;
    const { _id } = chapter;
    const outside: Place | null = within && { partId: null, after: { partId: within.partId } };
    return (
      <Row
        {...placeOf(line, index)}
        headerHeight={headerHeight}
        isCurrent={index === currentIndex}
        isFirst={chapter === chapters[0]}
        key={line.key}
        line={line}
        onDraft={() => actions.setDraft(chapter, !chapter.isDraft)}
        onFocusStep={(step) => focusStep(index, step)}
        onFold={(direction) => {
          if (within !== null && direction === "close") {
            focusLine(keyOf(within));
          }
        }}
        onHistory={() => book.openHistory(_id)}
        onMerge={() => void merge(chapter)}
        onMove={(step) => moveTo(line, chapterStep(outline, _id, step))}
        onMoveTo={(part: Part | null) => moveTo(line, part ? endOfPart(part) : outside)}
        onRemove={() => onAsk({ kind: "remove", chapter })}
        onRename={() => onAsk({ kind: "rename", chapter })}
        onStartPart={() => onStartPart(chapter)}
        parts={parts}
        projectId={book.projectId}
        status={book.statuses.get(_id)}
      />
    );
  };

  return (
    <ul
      className="relative"
      ref={listRef}
      // biome-ignore lint/style/noInlineStyles: 그리지 않은 줄까지 더한 높이다
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map(({ index }) => {
        const line = lines[index];
        return line && (isPartLine(line) ? partRow(line, index) : chapterRow(line, index));
      })}
      {drag?.mark?.kind === "line" && (
        <li
          aria-hidden={true}
          className={`pointer-events-none absolute top-0 right-2 z-1 -mt-px h-0.5 bg-focus ${drag.mark.isInside ? "left-6" : "left-2"}`}
          data-testid="drop-line"
          // biome-ignore lint/style/noInlineStyles: 놓일 자리는 끄는 동안 바뀐다
          style={{ transform: `translateY(${drag.mark.y}px)` }}
        />
      )}
    </ul>
  );
}
