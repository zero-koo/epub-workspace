import { type ComponentProps, useState } from "react";
import { isComposing } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { TextField } from "../../ui/field.js";
import type { MarkTarget } from "./rubyAndLink.js";

export interface MarkFormProps extends Pick<ComponentProps<"input">, "inputMode"> {
  label: string;
  target: MarkTarget | null;
  /** 넣지 못하면 이유를 준다. 빈 글이면 뺀다. */
  onSubmit: (value: string) => string | null;
}

/** 메뉴 자리에서 루비의 읽기나 링크의 주소를 묻는 칸. */
export function MarkForm({ label, target, onSubmit, inputMode }: MarkFormProps) {
  const [value, setValue] = useState(target?.value ?? "");
  const [error, setError] = useState<string>();
  const isOn = target?.isOn === true;
  return (
    <form
      className="flex w-80 max-w-full flex-wrap items-end gap-2 p-2"
      noValidate={true}
      onSubmit={(event) => {
        event.preventDefault();
        setError(onSubmit(value) ?? undefined);
      }}
    >
      <div className="min-w-40 flex-1">
        <TextField
          autoComplete="off"
          error={error}
          hint={isOn ? "비우면 뺍니다." : undefined}
          inputMode={inputMode}
          label={label}
          onChange={(next) => {
            setValue(next);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            // 한글을 조합하던 `Enter` 는 글자를 정하는 키다.
            if (event.key === "Enter" && isComposing(event)) {
              event.preventDefault();
            }
          }}
          ref={focusAtOnce}
          value={value}
        />
      </div>
      {isOn && <Button onClick={() => onSubmit("")}>빼기</Button>}
      <Button type="submit">{isOn ? "고치기" : "넣기"}</Button>
    </form>
  );
}

function focusAtOnce(input: HTMLInputElement | null): void {
  input?.focus();
  input?.select();
}
