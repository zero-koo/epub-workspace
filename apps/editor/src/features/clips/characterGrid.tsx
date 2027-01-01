import { type KeyboardEvent, useState } from "react";
import { Tooltip } from "../../ui/tooltip.js";
import { CHARACTERS } from "./characters.js";

const COLUMNS = 8;
const STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -COLUMNS,
  ArrowDown: COLUMNS,
};

export interface CharacterGridProps {
  labelledBy: string;
  isDisabled: boolean;
  onInsert: (character: string) => void;
}

/** 특수문자 격자. `Tab` 으로는 한 번에 지나고 안에서는 화살표로 옮긴다. 넣어도 초점이 남아 이어서 누를 수 있다. */
export function CharacterGrid({ labelledBy, isDisabled, onInsert }: CharacterGridProps) {
  const [tabStop, setTabStop] = useState(0);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, from: number) => {
    const next = destination(event, from);
    if (next !== null) {
      event.preventDefault();
      event.currentTarget.parentElement?.querySelectorAll("button").item(next).focus();
    }
  };

  return (
    <div aria-labelledby={labelledBy} className="grid grid-cols-8 gap-1" role="toolbar">
      {CHARACTERS.map(({ text, name }, index) => (
        <Tooltip key={text} label={name}>
          <button
            aria-label={name}
            className="flex h-8 items-center justify-center rounded-row border border-control bg-bg not-disabled:hover:bg-selected disabled:opacity-50"
            disabled={isDisabled}
            onClick={() => onInsert(text)}
            onFocus={() => setTabStop(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            // 원고의 커서와 고른 글을 지킨다.
            onMouseDown={(event) => event.preventDefault()}
            tabIndex={index === tabStop ? 0 : -1}
            type="button"
          >
            {text}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** 키가 옮겨 갈 칸. 격자의 밖이면 `null` 이다. */
function destination(
  { key, altKey, ctrlKey, metaKey }: KeyboardEvent,
  from: number,
): number | null {
  if (altKey || ctrlKey || metaKey) {
    return null;
  }
  if (key === "Home" || key === "End") {
    return key === "Home" ? 0 : CHARACTERS.length - 1;
  }
  const next = from + (STEPS[key] ?? 0);
  return next === from || next < 0 || next >= CHARACTERS.length ? null : next;
}
