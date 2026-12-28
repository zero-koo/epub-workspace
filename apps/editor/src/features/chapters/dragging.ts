import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import {
  dropTargetForElements,
  monitorForElements,
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import type { Chapter } from "./actions.js";
import { indexAtGap } from "./order.js";
import { scrollerOf } from "./scroller.js";

const CHAPTER = Symbol("chapter");

type DragData = Record<string | symbol, unknown>;

export const dragDataOf = (chapterId: Id<"chapters">): DragData => ({ [CHAPTER]: chapterId });
const chapterIn = (data: DragData) => data[CHAPTER] as Id<"chapters">;

/** 끌고 있는 챕터와 놓일 틈. 맨 위의 틈이 0 이다. */
export interface Drag {
  chapterId: Id<"chapters">;
  /** 목록 밖에 있거나 놓아도 제자리면 `null` 이다. */
  gap: number | null;
}

interface DropOptions {
  chapters: readonly Chapter[];
  rowHeight: number;
  onMove: (from: number, to: number) => void;
}

/**
 * 챕터를 끌어 놓는 자리. 줄마다 두지 않고 `areaRef` 하나로 받아 줄의 높이로 틈을 셈한다. 그리지 않은 줄이나 마지막 줄
 * 아래에 놓아도 된다.
 */
export function useChapterDrop(
  areaRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  { chapters, rowHeight, onMove }: DropOptions,
): Drag | null {
  const [drag, setDrag] = useState<Drag | null>(null);

  const placeAt = useEffectEvent((data: DragData, clientY: number) => {
    const from = chapters.findIndex(({ _id }) => _id === chapterIn(data));
    const list = listRef.current;
    if (from === -1 || list === null) {
      return null;
    }
    const rows = Math.round((clientY - list.getBoundingClientRect().top) / rowHeight);
    const gap = Math.min(Math.max(rows, 0), chapters.length);
    const to = indexAtGap(from, gap);
    return to === from ? null : { from, to, gap };
  });
  const drop = useEffectEvent((data: DragData, clientY: number) => {
    const place = placeAt(data, clientY);
    if (place !== null) {
      onMove(place.from, place.to);
    }
  });

  useEffect(() => {
    const element = areaRef.current;
    const scroller = scrollerOf(element);
    if (element === null || scroller === null) {
      return;
    }
    const isChapter = ({ source }: { source: { data: DragData } }) => CHAPTER in source.data;
    return combine(
      dropTargetForElements({
        element,
        canDrop: isChapter,
        onDrag: ({ source, location }) =>
          setDrag({
            chapterId: chapterIn(source.data),
            gap: placeAt(source.data, location.current.input.clientY)?.gap ?? null,
          }),
        onDragLeave: () => setDrag((last) => last && { ...last, gap: null }),
        onDrop: ({ source, location }) => drop(source.data, location.current.input.clientY),
      }),
      // 목록 밖에 놓거나 `Esc` 로 그만두면 위의 `onDrop` 이 불리지 않는다.
      monitorForElements({
        canMonitor: isChapter,
        onDragStart: ({ source }) => setDrag({ chapterId: chapterIn(source.data), gap: null }),
        onDrop: () => setDrag(null),
      }),
      autoScrollForElements({ element: scroller, canScroll: isChapter }),
    );
  }, [areaRef]);

  return drag;
}
