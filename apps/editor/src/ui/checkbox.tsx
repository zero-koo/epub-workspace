import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";

export interface CheckboxProps {
  /** 읽는 이름. */
  label: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  disabled?: boolean;
}

/** 목록의 줄에서 고르는 칸. */
export function Checkbox({ label, isOn, onChange, disabled = false }: CheckboxProps) {
  return (
    <BaseCheckbox.Root
      aria-label={label}
      checked={isOn}
      className="flex size-4 shrink-0 items-center justify-center rounded-cover border border-control bg-bg data-checked:border-primary data-checked:bg-primary data-disabled:opacity-50"
      disabled={disabled}
      onCheckedChange={onChange}
    >
      <BaseCheckbox.Indicator className="text-on-primary">
        <Check aria-hidden={true} size={12} strokeWidth={3} />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
