import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { isComposing } from "../../lib/shortcuts.js";
import { IconButton } from "../../ui/button.js";

export interface SidePanelProps {
  title: string;
  onClose: () => void;
  /** 창이 닫히며 돌아갈 버튼이 없으면 원고로 간다. */
  onFocusManuscript: () => void;
  children: ReactNode;
}

/**
 * 레일 옆의 창(docs/SCREENS.md §9.8, §9.9). 원고를 막지 않아 초점을 가두지 않는다. 열려 있는 동안만 그린다.
 *
 * 열면 첫 입력 칸이나 제목으로 초점이 가고, 창 안에서 닫으면 연 곳으로 돌아간다.
 */
export function SidePanel({ title, onClose, onFocusManuscript, children }: SidePanelProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<Element | null>(null);

  useEffect(() => {
    openerRef.current = document.activeElement;
    (panelRef.current?.querySelector("input") ?? titleRef.current)?.focus();
  }, []);

  const close = () => {
    const opener = openerRef.current;
    onClose();
    // Safari 는 누른 버튼에 초점을 주지 않고, 좁은 창의 레일은 서랍과 함께 사라진다.
    if (opener instanceof HTMLElement && opener !== document.body && opener.checkVisibility()) {
      opener.focus();
    } else {
      onFocusManuscript();
    }
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: 안의 어디에 초점이 있어도 `Esc` 로 닫힌다
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !isComposing(event)) {
          event.preventDefault();
          close();
        }
      }}
      ref={panelRef}
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold outline-none" id={titleId} ref={titleRef} tabIndex={-1}>
          {title}
        </h2>
        <IconButton icon={X} label="닫기" onClick={close} />
      </header>
      {children}
    </section>
  );
}
