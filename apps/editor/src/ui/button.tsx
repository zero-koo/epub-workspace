import { Button as BaseButton } from "@base-ui/react/button";
import { createLink } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode, Ref } from "react";
import { Tooltip } from "./tooltip.js";

/** `primary` 는 화면에 하나, `danger` 는 되돌릴 수 없는 일, `quiet` 는 막대와 목록 안의 버튼이다. */
export type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";

const SHAPE =
  "inline-flex h-8 min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control border font-medium transition-opacity duration-150 data-disabled:cursor-default data-disabled:opacity-50";

const COLORS: Record<ButtonVariant, string> = {
  primary: "border-primary bg-primary text-on-primary not-data-disabled:hover:opacity-85",
  secondary: "border-control bg-bg text-text not-data-disabled:hover:bg-selected",
  danger: "border-danger bg-bg text-danger not-data-disabled:hover:bg-danger-bg",
  quiet:
    "border-transparent text-text not-data-disabled:hover:bg-selected aria-pressed:bg-selected aria-pressed:font-semibold data-popup-open:bg-selected",
};

interface Look {
  variant?: ButtonVariant | undefined;
}

export interface ButtonProps extends Omit<ComponentProps<"button">, "className">, Look {
  /** 일이 끝날 때까지 누를 수 없다. 초점은 버튼에 남는다. */
  isPending?: boolean | undefined;
}

export function Button({
  variant = "secondary",
  isPending = false,
  disabled = false,
  ...props
}: ButtonProps) {
  return (
    <BaseButton
      {...props}
      aria-busy={isPending || undefined}
      className={`${SHAPE} ${COLORS[variant]} px-3`}
      disabled={disabled || isPending}
      focusableWhenDisabled={isPending}
    />
  );
}

export interface IconButtonProps extends Omit<ButtonProps, "children" | "aria-label"> {
  /** 읽는 이름이자 말풍선. */
  label: string;
  icon: LucideIcon;
}

export function IconButton({
  label,
  icon: Icon,
  variant = "quiet",
  isPending = false,
  disabled = false,
  ...props
}: IconButtonProps) {
  return (
    <Tooltip label={label}>
      <BaseButton
        {...props}
        aria-busy={isPending || undefined}
        aria-label={label}
        className={`${SHAPE} ${COLORS[variant]} w-8 shrink-0`}
        disabled={disabled || isPending}
        focusableWhenDisabled={isPending}
      >
        <Icon aria-hidden={true} size={18} />
      </BaseButton>
    </Tooltip>
  );
}

interface AnchorProps extends Omit<ComponentProps<"a">, "className">, Look {
  children?: ReactNode;
  ref?: Ref<HTMLAnchorElement>;
}

function Anchor({ variant = "secondary", children, ...props }: AnchorProps) {
  return (
    <a {...props} className={`${SHAPE} ${COLORS[variant]} px-3`}>
      {children}
    </a>
  );
}

/** 버튼처럼 보이는 링크. 다른 주소로 가면 버튼 대신 이것을 쓴다. */
export const ButtonLink = createLink(Anchor);
