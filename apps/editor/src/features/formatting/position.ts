/** 떠 있는 메뉴와 버튼의 자리. 모두 창을 기준으로 한 px 이다. */

import { posToDOMRect } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";

export type Box = Pick<DOMRect, "bottom" | "left" | "right" | "top">;
type Size = Pick<DOMRect, "height" | "width">;

interface Place {
  left: number;
  top: number;
}

const GAP = 8;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max));

/** 원고가 보이는 자리. 위 막대와 상태 줄에 가린 부분을 뺀다. */
export function visibleBox({ dom }: EditorView): Box {
  const { clientHeight: bottom, clientWidth: right } = document.documentElement;
  const box = dom.closest("main")?.getBoundingClientRect();
  return {
    left: 0,
    right,
    top: Math.max(0, box?.top ?? 0),
    bottom: Math.min(bottom, box?.bottom ?? bottom),
  };
}

export function selectionBox(view: EditorView): Box {
  const { from, to } = view.state.selection;
  return posToDOMRect(view, from, to);
}

/** 고른 글의 바로 위. 자리가 없으면 아래, 거기도 없으면 보이는 자리의 끝이다. 고른 글이 안 보이면 `null` 이고, `isKept` 면 끝에 남는다. */
export function besideSelection(
  text: Box,
  { width, height }: Size,
  visible: Box,
  { isKept = false }: { isKept?: boolean } = {},
): Place | null {
  if (!isKept && (text.bottom < visible.top || text.top > visible.bottom)) {
    return null;
  }
  const above = text.top - GAP - height;
  const wanted = above >= visible.top + GAP ? above : text.bottom + GAP;
  return {
    left: clamp(
      (text.left + text.right - width) / 2,
      visible.left + GAP,
      visible.right - GAP - width,
    ),
    top: clamp(wanted, visible.top + GAP, visible.bottom - GAP - height),
  };
}

/** 빈 문단의 왼쪽. 여백이 좁으면 글이 시작하는 곳을 가리지 않게 오른쪽 끝이다. */
export function besideParagraph(line: Box, { width, height }: Size, visible: Box): Place | null {
  const middle = (line.top + line.bottom) / 2;
  if (middle < visible.top || middle > visible.bottom) {
    return null;
  }
  const left = line.left - GAP / 2 - width;
  return { left: left >= visible.left ? left : line.right - width, top: middle - height / 2 };
}
