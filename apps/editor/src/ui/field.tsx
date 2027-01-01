import { Field } from "@base-ui/react/field";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { countCharacters, formatCount } from "../lib/format.js";

const CONTROL =
  "w-full rounded-control border border-control bg-bg px-3 text-text placeholder:text-muted data-disabled:opacity-50 data-invalid:border-danger";
const NOTE = "text-status text-muted";
/** 상한의 이만큼을 넘으면 글자 수를 보인다(docs/SCREENS.md §13.1). */
const COUNTER_FROM = 0.9;

interface FieldProps {
  label: string;
  /** 칸 아래의 설명. */
  hint?: ReactNode;
  /** 칸이 틀린 이유. 있으면 틀린 칸으로 보이고 읽어 준다. */
  error?: string | undefined;
}

interface TextProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
  /** 글자 수의 상한. 넘쳐도 막지 않는다. 서버와 같이 코드 포인트로 센다. */
  limit?: number;
}

export interface TextFieldProps
  extends TextProps,
    Omit<ComponentProps<"input">, "className" | "style" | "defaultValue" | keyof TextProps> {}

export function TextField({
  label,
  hint,
  error,
  value,
  onChange,
  limit,
  ...props
}: TextFieldProps) {
  return (
    <Labeled error={error} hint={hint} label={label} limit={limit} value={value}>
      <Field.Control
        {...props}
        className={`${CONTROL} h-8`}
        onValueChange={onChange}
        value={value}
      />
    </Labeled>
  );
}

export interface NotedFieldProps
  extends Omit<
    ComponentProps<"input">,
    "className" | "style" | "defaultValue" | "value" | "onChange"
  > {
  /** 읽는 이름. 보이지 않으므로 `note` 나 `placeholder` 가 무슨 칸인지 알려야 한다. */
  label: string;
  /** 칸 안의 오른쪽에 흐리게 두는 말. */
  note: ReactNode;
  value: string;
  onChange: (value: string) => void;
}

/** 좁은 곳에 두는 이름 없는 칸. */
export function NotedField({ label, note, onChange, disabled = false, ...props }: NotedFieldProps) {
  return (
    <Field.Root
      className="flex h-8 items-center rounded-control border border-control bg-bg focus-within:outline-2 focus-within:outline-focus focus-within:outline-offset-2 data-disabled:opacity-50"
      disabled={disabled}
    >
      <Field.Control
        {...props}
        aria-label={label}
        className="h-full min-w-0 flex-1 rounded-control bg-transparent px-3 text-text outline-none placeholder:text-muted"
        onValueChange={onChange}
      />
      <span className="shrink-0 pr-3 text-muted text-status">{note}</span>
    </Field.Root>
  );
}

export interface TextAreaProps
  extends TextProps,
    Omit<ComponentProps<"textarea">, "className" | "style" | "defaultValue" | keyof TextProps> {}

export function TextArea({
  label,
  hint,
  error,
  value,
  onChange,
  limit,
  rows = 4,
  ...props
}: TextAreaProps) {
  return (
    <Labeled error={error} hint={hint} label={label} limit={limit} value={value}>
      <Field.Control
        className={`${CONTROL} py-2`}
        onValueChange={onChange}
        render={<textarea {...props} rows={rows} />}
        value={value}
      />
    </Labeled>
  );
}

function Labeled({
  label,
  hint,
  error,
  value,
  limit,
  children,
}: FieldProps & { value: string; limit: number | undefined; children: ReactNode }) {
  const count = limit === undefined ? 0 : countCharacters(value);
  return (
    <Field.Root className="flex flex-col gap-1" invalid={error !== undefined}>
      <Field.Label className="font-medium">{label}</Field.Label>
      {children}
      {error !== undefined && (
        <Field.Error className="text-danger text-status" match={true}>
          {error}
        </Field.Error>
      )}
      {hint !== undefined && <Field.Description className={NOTE}>{hint}</Field.Description>}
      {limit !== undefined && count > limit * COUNTER_FROM && (
        <Field.Description className={count > limit ? "text-danger text-status" : NOTE}>
          {formatCount(count)} / {formatCount(limit)}
        </Field.Description>
      )}
    </Field.Root>
  );
}

export interface SelectFieldProps<Value extends string> extends FieldProps {
  value: Value;
  onChange: (value: Value) => void;
  options: readonly { value: Value; label: string }[];
}

/** 여럿 가운데 하나를 고르는 칸. */
export function SelectField<Value extends string>({
  label,
  hint,
  error,
  value,
  onChange,
  options,
}: SelectFieldProps<Value>) {
  return (
    <Field.Root className="flex flex-col gap-1" invalid={error !== undefined}>
      <BaseSelect.Root
        items={options}
        onValueChange={(next) => {
          if (next !== null) {
            onChange(next);
          }
        }}
        value={value}
      >
        <BaseSelect.Label className="font-medium">{label}</BaseSelect.Label>
        <BaseSelect.Trigger className={`${CONTROL} flex h-8 items-center justify-between gap-2`}>
          <BaseSelect.Value className="truncate" />
          <BaseSelect.Icon>
            <ChevronDown aria-hidden={true} size={16} />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
        <BaseSelect.Portal>
          <BaseSelect.Positioner
            alignItemWithTrigger={false}
            className="z-50 outline-none"
            sideOffset={4}
          >
            <BaseSelect.Popup className="max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-control border border-line bg-panel p-1 text-text shadow-floating outline-none transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0">
              {options.map((option) => (
                <BaseSelect.Item
                  className="flex min-h-8 cursor-default select-none items-center gap-2 rounded-row px-3 py-1 outline-none data-highlighted:bg-selected"
                  key={option.value}
                  value={option.value}
                >
                  <BaseSelect.ItemText className="flex-1">{option.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator>
                    <Check aria-hidden={true} size={16} />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
      {error !== undefined && (
        <Field.Error className="text-danger text-status" match={true}>
          {error}
        </Field.Error>
      )}
      {hint !== undefined && <Field.Description className={NOTE}>{hint}</Field.Description>}
    </Field.Root>
  );
}

export interface SwitchFieldProps {
  label: string;
  hint?: ReactNode;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

export function SwitchField({ label, hint, isOn, onChange }: SwitchFieldProps) {
  return (
    <Field.Root className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <Field.Label className="font-medium" nativeLabel={false} render={<span />}>
          {label}
        </Field.Label>
        {hint !== undefined && <Field.Description className={NOTE}>{hint}</Field.Description>}
      </div>
      <BaseSwitch.Root
        checked={isOn}
        className="flex h-5 w-9 shrink-0 items-center rounded-full border border-control bg-bg px-0.5 data-checked:border-primary data-checked:bg-primary"
        onCheckedChange={onChange}
      >
        <BaseSwitch.Thumb className="size-3.5 rounded-full bg-control data-checked:translate-x-4 data-checked:bg-on-primary" />
      </BaseSwitch.Root>
    </Field.Root>
  );
}
