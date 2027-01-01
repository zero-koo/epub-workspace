import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

export interface SegmentsProps<Value extends string> {
  /** 읽는 이름. */
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string }[];
  disabled?: boolean;
}

/** 보이는 범위를 둘셋 가운데 고른다. 화살표로 옮긴다. */
export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
  disabled = false,
}: SegmentsProps<Value>) {
  return (
    <RadioGroup
      aria-label={label}
      className="flex rounded-control bg-selected p-0.5"
      disabled={disabled}
      onValueChange={(next) => onChange(next as Value)}
      value={value}
    >
      {options.map((option) => (
        <Radio.Root
          aria-label={option.label}
          className="flex h-7 flex-1 cursor-default select-none items-center justify-center rounded-row data-checked:bg-bg data-disabled:opacity-50 data-checked:font-semibold data-checked:text-primary"
          key={option.value}
          value={option.value}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
