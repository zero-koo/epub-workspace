import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement } from "react";

export interface TooltipProps {
  label: string;
  /** 말풍선이 붙는 버튼. 읽는 이름은 버튼이 따로 갖는다. 말풍선은 마우스와 키보드에만 보인다. */
  children: ReactElement;
}

export function Tooltip({ label, children }: TooltipProps) {
  return (
    <BaseTooltip.Root
      onOpenChange={(_, details) => {
        // 닫기 버튼의 말풍선이 떠 있어도 `Esc` 한 번에 창까지 닫힌다.
        details.allowPropagation();
      }}
    >
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="z-50" sideOffset={6}>
          <BaseTooltip.Popup className="max-w-70 rounded-row bg-primary px-2 py-1 text-on-primary text-status shadow-floating transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0">
            {label}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
