import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { BookSession } from "../../contracts.js";
import type { ChapterActions } from "./actions.js";
import type { Chapter } from "./chapter.js";
import { RemoveDialog, RenameDialog } from "./dialogs.js";
import { useChapterDrop } from "./dragging.js";
import { stepFrom } from "./order.js";
import { Row } from "./row.js";
import { scrollerOf, useGeometry } from "./scroller.js";

const OVERSCAN = 8;

export interface RowsProps {
  book: BookSession;
  chapters: Chapter[];
  currentId: Id<"chapters"> | null;
  actions: ChapterActions;
  /** 끌어 놓을 수 있는 자리. */
  areaRef: RefObject<HTMLElement | null>;
  /** 목록 위에 붙박이로 있는 머리. */
  headerRef: RefObject<HTMLElement | null>;
}

/** 묻는 창. 닫히는 동안에도 챕터의 이름이 보이도록 `isOpen` 만 끈다. */
interface Asking {
  kind: "rename" | "remove";
  chapter: Chapter;
  isOpen: boolean;
}

/** 보이는 줄만 그린다. 초점이 있는 줄과 끄는 줄은 밀려나도 남긴다. */
export function Rows({ book, chapters, currentId, actions, areaRef, headerRef }: RowsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  /** 초점이 있는 줄. 초점이 목록을 떠나면 `null` 이고, 다시 들어오면 지금 챕터부터다. */
  const [focusedId, setFocusedId] = useState<Id<"chapters"> | null>(null);
  const { rowHeight, listTop, headerHeight } = useGeometry(listRef, headerRef);
  const drag = useChapterDrop(areaRef, listRef, { chapters, rowHeight, onMove: actions.move });

  const indexOf = (id: Id<"chapters"> | null) => chapters.findIndex(({ _id }) => _id === id);
  const currentIndex = indexOf(currentId);
  const focusedIndex = indexOf(focusedId);
  const draggedIndex = indexOf(drag?.chapterId ?? null);
  const tabStop = [focusedIndex, currentIndex, 0].find((index) => index !== -1) ?? 0;

  const virtualizer = useVirtualizer({
    count: chapters.length,
    getScrollElement: () => scrollerOf(listRef.current),
    estimateSize: () => rowHeight,
    getItemKey: (index) => chapters[index]?._id ?? index,
    overscan: OVERSCAN,
    scrollMargin: listTop,
    scrollPaddingStart: headerHeight,
    rangeExtractor: (range) => {
      const kept = [tabStop, ...(draggedIndex === -1 ? [] : [draggedIndex])];
      return [...new Set([...defaultRangeExtractor(range), ...kept])].sort((a, b) => a - b);
    },
  });

  const showCurrent = useEffectEvent(() => {
    if (currentIndex !== -1) {
      virtualizer.scrollToIndex(currentIndex);
    }
  });
  const isPlaced = listTop > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 챕터를 열 때만 민다. 순서만 바뀌었을 때 밀면 보던 자리를 잃는다
  useEffect(showCurrent, [currentId, isPlaced]);

  const focusRow = (index: number) => {
    // 그리지 않은 줄에는 초점을 줄 수 없다. 그린 뒤에 준다.
    flushSync(() => setFocusedId(chapters[index]?._id ?? null));
    listRef.current
      ?.querySelector<HTMLElement>(`[aria-posinset="${index + 1}"] a`)
      ?.focus({ preventScroll: true });
    virtualizer.scrollToIndex(index);
  };
  /** 합친 줄은 없어진다. 그 사이 원고나 다른 칸에서 쓰고 있지 않으면 앞 줄로 간다. */
  const merge = async (index: number, chapter: Chapter) => {
    const isMerged = await actions.merge(chapter);
    if (isMerged && !document.activeElement?.matches("input, textarea, [contenteditable=true]")) {
      focusRow(index - 1);
    }
  };
  const ask = (kind: Asking["kind"], chapter: Chapter) =>
    setAsking({ kind, chapter, isOpen: true });
  const closeDialog = () => setAsking((last) => last && { ...last, isOpen: false });

  return (
    <>
      <ul
        className="relative"
        ref={listRef}
        // biome-ignore lint/style/noInlineStyles: 그리지 않은 줄까지 더한 높이다
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map(({ index, key, start }) => {
          const chapter = chapters[index];
          return (
            chapter && (
              <Row
                chapter={chapter}
                count={chapters.length}
                headerHeight={headerHeight}
                height={rowHeight}
                index={index}
                isCurrent={index === currentIndex}
                isDragged={index === draggedIndex}
                isTabStop={index === tabStop}
                key={key}
                onBlur={({ relatedTarget }) => {
                  if (!listRef.current?.contains(relatedTarget)) {
                    setFocusedId(null);
                  }
                }}
                onDraft={() => actions.setDraft(chapter, !chapter.isDraft)}
                onFocus={() => setFocusedId(chapter._id)}
                onFocusStep={(step) => focusRow(stepFrom(index, step, chapters.length))}
                onHistory={() => book.openHistory(chapter._id)}
                onMerge={() => void merge(index, chapter)}
                onMove={(step) => {
                  const to = stepFrom(index, step, chapters.length);
                  // 메뉴가 닫히며 초점이 돌아올 때까지 멀리 간 줄을 남긴다.
                  setFocusedId(chapter._id);
                  actions.move(index, to);
                  virtualizer.scrollToIndex(to);
                }}
                onRemove={() => ask("remove", chapter)}
                onRename={() => ask("rename", chapter)}
                projectId={book.projectId}
                status={book.statuses.get(chapter._id)}
                top={start - listTop}
              />
            )
          );
        })}
        {drag !== null && drag.gap !== null && (
          <li
            aria-hidden={true}
            data-testid="drop-line"
            className="pointer-events-none absolute inset-x-2 top-0 z-1 -mt-px h-0.5 bg-focus"
            // biome-ignore lint/style/noInlineStyles: 놓일 자리는 끄는 동안 바뀐다
            style={{ transform: `translateY(${drag.gap * rowHeight}px)` }}
          />
        )}
      </ul>
      {asking !== null && (
        <>
          <RenameDialog
            chapter={asking.chapter}
            onClose={closeDialog}
            onRename={(title) => actions.rename(asking.chapter, title)}
            open={asking.isOpen && asking.kind === "rename"}
          />
          <RemoveDialog
            chapter={asking.chapter}
            onClose={closeDialog}
            onRemove={() => actions.remove(asking.chapter)}
            open={asking.isOpen && asking.kind === "remove"}
          />
        </>
      )}
    </>
  );
}
