import { X } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import type { PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { isComposing } from "../../lib/shortcuts.js";
import { Button, IconButton } from "../../ui/button.js";
import { useReturnFocus } from "../../ui/returnFocus.js";

export interface SidePanelProps extends PanelProps {
  title: string;
  /** 연 곳이 없어졌으면 여기로 간다. */
  onFocusManuscript: () => void;
  children: ReactNode;
}

/**
 * 레일 옆의 창(docs/SCREENS.md §9.8, §9.9). 원고를 막지 않아 초점을 가두지 않는다.
 *
 * 열면 첫 입력 칸이나 제목으로 초점이 가고, 창 안에서 닫으면 연 곳으로 돌아간다.
 */
export function SidePanel({ title, open, onClose, onFocusManuscript, children }: SidePanelProps) {
  const { popupRef, finalFocus } = useReturnFocus(open);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);

  // 그린 뒤로 미루면 `⌘F` 다음에 바로 친 글자가 원고에 들어간다. 연 곳을 적는 `useReturnFocus` 보다 뒤여야 한다.
  useLayoutEffect(() => {
    if (open) {
      const heading = titleRef.current;
      const field = heading
        ?.closest("section")
        ?.querySelector<HTMLInputElement>("input:enabled:not([type=radio])");
      (field ?? heading)?.focus();
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const close = () => {
    const target = finalFocus();
    onClose();
    // 화면의 제목은 연 곳이 없어졌다는 뜻이다. 찾던 작가에게는 원고가 가깝다.
    if (target === false || target.matches("h1")) {
      onFocusManuscript();
    } else {
      // 원고로 돌아갈 때 브라우저가 원고의 처음으로 밀지 않게 한다.
      target.focus({ preventScroll: true });
    }
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: 안의 어디에 초점이 있어도 `Esc` 로 닫힌다
    <section
      aria-labelledby={titleId}
      className="flex min-h-full flex-col gap-4 p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !isComposing(event)) {
          event.preventDefault();
          close();
        }
      }}
      ref={popupRef}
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

/** 창의 맨 아래에 붙는 줄. 키를 아주 낮춘 창에서는 목록을 가리지 않게 흘러간다. */
export function PanelFooter({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 -mb-4 [@media(min-height:32rem)]:sticky bottom-0 mt-auto flex min-h-14 items-center justify-between gap-2 border-line border-t bg-panel px-4 py-3">
      {children}
    </div>
  );
}

interface GroupProps {
  title: string;
  /** 제목의 오른쪽에 두는 것. */
  aside?: ReactNode;
  children?: ReactNode;
}

export function Group({ title, aside, children }: GroupProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="min-w-0 truncate font-semibold" id={id}>
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 긴 목록의 나머지를 잇는 버튼. 남은 것이 없으면 없다. */
export function More({ left, unit, onMore }: { left: number; unit: string; onMore: () => void }) {
  return (
    left > 0 && (
      <div>
        <Button onClick={onMore}>{`더 보기 · ${formatCount(left)}${unit} 남음`}</Button>
      </div>
    )
  );
}
