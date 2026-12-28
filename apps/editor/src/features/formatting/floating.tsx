import type { Editor } from "@tiptap/core";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";

export interface FloatingProps {
  editor: Editor;
  /** 지금 있을 자리. 보이지 않아야 하면 `null` 이다. */
  place: (size: DOMRect) => { left: number; top: number } | null;
  className: string;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/** 원고의 어떤 자리를 따라다니는 상자. 글이 바뀌거나 밀리거나 창의 크기가 바뀌면 다시 놓는다. */
export function Floating({ editor, place, className, children, ref }: FloatingProps) {
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => box.current as HTMLDivElement);

  const move = () => {
    const { current } = box;
    if (current === null || editor.isDestroyed) {
      return;
    }
    const at = place(current.getBoundingClientRect());
    current.style.visibility = at === null ? "hidden" : "visible";
    if (at !== null) {
      current.style.left = `${at.left}px`;
      current.style.top = `${at.top}px`;
    }
  };
  const latest = useRef(move);
  useLayoutEffect(() => {
    latest.current = move;
    move();
  });

  useEffect(() => {
    const follow = () => latest.current();
    const observer = new ResizeObserver(follow);
    observer.observe(editor.view.dom);
    if (box.current !== null) {
      observer.observe(box.current);
    }
    editor.on("transaction", follow);
    addEventListener("scroll", follow, { capture: true, passive: true });
    addEventListener("resize", follow);
    return () => {
      observer.disconnect();
      editor.off("transaction", follow);
      removeEventListener("scroll", follow, { capture: true });
      removeEventListener("resize", follow);
    };
  }, [editor]);

  return (
    <div className={`fixed ${className}`} ref={box}>
      {children}
    </div>
  );
}
