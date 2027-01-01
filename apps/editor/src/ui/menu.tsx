import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { createLink } from "@tanstack/react-router";
import { Check, ChevronRight } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { useReturnFocus } from "./returnFocus.js";

const POPUP =
  "max-h-(--available-height) min-w-40 max-w-80 overflow-y-auto rounded-control border border-line bg-panel p-1 text-text shadow-floating outline-none transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0";
const ITEM =
  "flex min-h-8 cursor-default select-none items-center gap-2 rounded-row px-3 py-1 outline-none data-disabled:opacity-50 data-highlighted:bg-selected";

export interface MenuProps {
  /** 메뉴를 여는 버튼. */
  trigger: ReactElement;
  /** `MenuItem`, `MenuLink`, `Submenu`, `MenuChoices`, `MenuSeparator`. */
  children: ReactNode;
  align?: "start" | "end";
}

export function Menu({ trigger, children, align = "start" }: MenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <BaseMenu.Root onOpenChange={setOpen} open={open}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner align={align} className="z-50 outline-none" sideOffset={4}>
          <Popup open={open}>{children}</Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export interface ContextMenuProps {
  /** 오른쪽 버튼으로 누르는 자리. 같은 메뉴를 여는 버튼이 따로 있어야 한다(docs/SCREENS.md §3.5). */
  children: ReactElement;
  items: ReactNode;
}

export function ContextMenu({ children, items }: ContextMenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <BaseContextMenu.Root onOpenChange={setOpen} open={open}>
      <BaseContextMenu.Trigger render={children} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50 outline-none">
          <Popup open={open}>{items}</Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

function Popup({ open, children }: { open: boolean; children: ReactNode }) {
  const { popupRef, finalFocus } = useReturnFocus(open);
  return (
    <BaseMenu.Popup className={POPUP} finalFocus={finalFocus} ref={popupRef}>
      {children}
    </BaseMenu.Popup>
  );
}

export interface MenuItemProps {
  onSelect: () => void;
  isDisabled?: boolean;
  /** 되돌릴 수 없는 일. */
  isDanger?: boolean;
  /** 오른쪽에 흐리게 적는 단축키. */
  shortcut?: string;
  children: ReactNode;
}

export function MenuItem({
  onSelect,
  isDisabled = false,
  isDanger = false,
  shortcut,
  children,
}: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={isDanger ? `${ITEM} text-danger` : ITEM}
      disabled={isDisabled}
      onClick={onSelect}
    >
      <span className="flex-1">{children}</span>
      {shortcut !== undefined && <span className="text-muted text-status">{shortcut}</span>}
    </BaseMenu.Item>
  );
}

export interface SubmenuProps {
  label: string;
  /** `MenuItem` 들. */
  children: ReactNode;
}

/** 옆에 다시 열리는 메뉴. 고를 것이 여럿인 일 하나를 담는다. */
export function Submenu({ label, children }: SubmenuProps) {
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger className={`${ITEM} data-popup-open:bg-selected`}>
        <span className="flex-1">{label}</span>
        <ChevronRight aria-hidden={true} className="text-muted" size={16} />
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="z-50 outline-none">
          <BaseMenu.Popup className={POPUP}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

function LinkItem(props: Omit<ComponentProps<"a">, "className" | "style">) {
  return <BaseMenu.LinkItem {...props} className={ITEM} closeOnClick={true} />;
}

/** 다른 주소로 가는 항목. */
export const MenuLink = createLink(LinkItem);

export interface MenuChoicesProps<Value extends string> {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  choices: readonly { value: Value; label: string }[];
}

/** 여럿 가운데 하나를 고르는 묶음(화면색, 원고 글꼴). */
export function MenuChoices<Value extends string>({
  label,
  value,
  onChange,
  choices,
}: MenuChoicesProps<Value>) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="px-3 py-1 text-muted text-status">
        {label}
      </BaseMenu.GroupLabel>
      <BaseMenu.RadioGroup onValueChange={onChange} value={value}>
        {choices.map((choice) => (
          <BaseMenu.RadioItem
            className={ITEM}
            closeOnClick={true}
            key={choice.value}
            value={choice.value}
          >
            <span className="flex-1">{choice.label}</span>
            <BaseMenu.RadioItemIndicator>
              <Check aria-hidden={true} size={16} />
            </BaseMenu.RadioItemIndicator>
          </BaseMenu.RadioItem>
        ))}
      </BaseMenu.RadioGroup>
    </BaseMenu.Group>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="-mx-1 my-1 h-px bg-line" />;
}
