import type { Editor } from "@tiptap/core";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { textIn } from "./markRuns.js";

/** 메뉴가 보이는 것. `ruby` 와 `link` 는 메뉴 자리에서 읽기와 주소를 묻는다. */
export type Stage = "hidden" | "tools" | "ruby" | "link";

/** 키보드로 고르다 멈춘 것으로 보는 시간(docs/SCREENS.md §9.3). */
const KEYBOARD_PAUSE = 300;
/** 버튼을 놓은 뒤 브라우저가 고른 것을 ProseMirror 가 읽기까지. */
const POINTER_PAUSE = 50;

export interface MenuStage {
  stage: Stage;
  setStage: (stage: Stage) => void;
  /** 초점이 메뉴나 메뉴에서 연 목록 안에 있다. */
  isFocusInside: RefObject<boolean>;
  /** 초점이 메뉴를 떠난 것 같을 때 부른다. */
  leave: () => void;
}

/** 고른 글의 메뉴가 언제 뜨고 사라지는지. 뜰 때 초점을 가져가지 않는다. */
export function useMenuStage(editor: Editor): MenuStage {
  const [stage, setStage] = useState<Stage>("hidden");
  const isFocusInside = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isPointerDown = useRef(false);

  const hasText = () => textIn(editor.state.doc, editor.state.selection) !== null;
  const hide = () => {
    clearTimeout(timer.current);
    setStage("hidden");
  };
  const showAfter = (pause: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const { view, isEditable } = editor;
      if (isEditable && view.hasFocus() && !view.composing && view.dragging === null && hasText()) {
        setStage((now) => (now === "hidden" ? "tools" : now));
      }
    }, pause);
  };

  const onSelect = useEffectEvent(() => {
    if (!hasText()) {
      hide();
    } else if (stage === "hidden" && !isPointerDown.current) {
      showAfter(KEYBOARD_PAUSE);
    }
  });
  const onUpdate = useEffectEvent(() => {
    if (!editor.isEditable) {
      hide();
    }
  });
  const onPointerDown = useEffectEvent(({ button }: PointerEvent) => {
    if (button === 0) {
      isPointerDown.current = true;
      hide();
    }
  });
  const onPointerUp = useEffectEvent(() => {
    if (isPointerDown.current) {
      isPointerDown.current = false;
      showAfter(POINTER_PAUSE);
    }
  });
  const leave = () => {
    // 새로 초점을 받는 것은 이 이벤트 뒤에 정해진다.
    setTimeout(() => {
      if (!(editor.isDestroyed || editor.view.hasFocus() || isFocusInside.current)) {
        hide();
      }
    });
  };
  const onBlur = useEffectEvent(leave);

  useEffect(() => {
    const { dom } = editor.view;
    editor.on("selectionUpdate", onSelect);
    editor.on("update", onUpdate);
    editor.on("blur", onBlur);
    dom.addEventListener("pointerdown", onPointerDown);
    addEventListener("pointerup", onPointerUp);
    addEventListener("pointercancel", onPointerUp);
    return () => {
      clearTimeout(timer.current);
      editor.off("selectionUpdate", onSelect);
      editor.off("update", onUpdate);
      editor.off("blur", onBlur);
      dom.removeEventListener("pointerdown", onPointerDown);
      removeEventListener("pointerup", onPointerUp);
      removeEventListener("pointercancel", onPointerUp);
    };
  }, [editor]);

  return { stage, setStage, isFocusInside, leave };
}
