import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import {
  dropTargetForElements,
  monitorForElements,
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Anchor, Outline, Place } from "@epub/backend/convex/lib/outline.js";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import { chapterDropAt, type Drop, keyOf, type Line, partDropAt } from "./lines.js";
import { scrollerOf } from "./scroller.js";

const DRAGGED = Symbol("dragged");

type DragData = Record<string | symbol, unknown>;

export const dragDataOf = (dragged: Anchor): DragData => ({ [DRAGGED]: dragged });
const draggedIn = (data: DragData) => data[DRAGGED] as Anchor;

/** 끌고 있는 줄과 놓일 자리. */
export interface Drag {
  key: string;
  /** 목록 밖에 있거나 놓아도 제자리면 `null` 이다. */
  mark: Drop<object>["mark"] | null;
}

interface DropOptions {
  outline: Outline;
  lines: readonly Line[];
  tops: readonly number[];
  onMove: (chapterId: Id<"chapters">, place: Place) => void;
  onMovePart: (partId: string, after: Anchor | null) => void;
}

/**
 * 챕터와 부를 끌어 놓는 자리. 줄마다 두지 않고 `areaRef` 하나로 받아 줄의 자리로 셈한다. 그리지 않은 줄이나 마지막 줄 아래에
 * 놓아도 된다.
 */
export function useLineDrop(
  areaRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  { outline, lines, tops, onMove, onMovePart }: DropOptions,
): Drag | null {
  const [drag, setDrag] = useState<Drag | null>(null);

  const placeAt = useEffectEvent((data: DragData, clientY: number) => {
    const dragged = draggedIn(data);
    const list = listRef.current;
    if (list === null) {
      return null;
    }
    const surface = { outline, lines, tops };
    const y = clientY - list.getBoundingClientRect().top;
    if ("partId" in dragged) {
      const { partId } = dragged;
      const drop = partDropAt(surface, partId, y);
      return drop && { mark: drop.mark, run: () => onMovePart(partId, drop.after) };
    }
    const { chapterId } = dragged;
    const drop = chapterDropAt(surface, chapterId, y);
    return drop && { mark: drop.mark, run: () => onMove(chapterId, drop.place) };
  });
  const drop = useEffectEvent((data: DragData, clientY: number) => placeAt(data, clientY)?.run());

  useEffect(() => {
    const element = areaRef.current;
    const scroller = scrollerOf(element);
    if (element === null || scroller === null) {
      return;
    }
    const isLine = ({ source }: { source: { data: DragData } }) => DRAGGED in source.data;
    return combine(
      dropTargetForElements({
        element,
        canDrop: isLine,
        onDrag: ({ source, location }) =>
          setDrag({
            key: keyOf(draggedIn(source.data)),
            mark: placeAt(source.data, location.current.input.clientY)?.mark ?? null,
          }),
        onDragLeave: () => setDrag((last) => last && { ...last, mark: null }),
        onDrop: ({ source, location }) => drop(source.data, location.current.input.clientY),
      }),
      // 목록 밖에 놓거나 `Esc` 로 그만두면 위의 `onDrop` 이 불리지 않는다.
      monitorForElements({
        canMonitor: isLine,
        onDragStart: ({ source }) => setDrag({ key: keyOf(draggedIn(source.data)), mark: null }),
        onDrop: () => setDrag(null),
      }),
      autoScrollForElements({ element: scroller, canScroll: isLine }),
    );
  }, [areaRef]);

  return drag;
}
