import {
  BASIC_STYLE,
  type BookStyle,
  isSameStyle,
  PAPER_BOOK_STYLE,
  WEB_NOVEL_STYLE,
} from "@epub/epub/book-style";

interface Preset {
  name: string;
  hint: string;
  style: BookStyle;
  /** 작은 그림에서 문단의 첫 줄과 문단 사이. */
  sketch: { indent: string; gap: string };
}

const PRESETS: readonly Preset[] = [
  {
    name: "기본",
    hint: "첫 줄 들여쓰기",
    style: BASIC_STYLE,
    sketch: { indent: "ml-2", gap: "gap-1" },
  },
  {
    name: "웹소설",
    hint: "넓고 시원하게",
    style: WEB_NOVEL_STYLE,
    sketch: { indent: "", gap: "gap-2" },
  },
  {
    name: "종이책",
    hint: "양쪽 정렬",
    style: PAPER_BOOK_STYLE,
    sketch: { indent: "ml-2", gap: "gap-1 pt-2" },
  },
];

const LAST_LINES = ["w-full", "w-2/3", "w-5/6"];

interface PresetsProps {
  style: BookStyle;
  onChange: (style: BookStyle) => void;
}

/** 미리 만든 스타일. 하나라도 다르게 고치면 아무것도 켜져 있지 않다. */
export function Presets({ style, onChange }: PresetsProps) {
  return (
    <fieldset className="grid grid-cols-3 gap-2">
      <legend className="sr-only">미리 만든 스타일</legend>
      {PRESETS.map(({ name, hint, style: preset, sketch }, at) => (
        <button
          aria-pressed={isSameStyle(style, preset)}
          className="flex min-w-0 flex-col rounded-control border border-control bg-bg p-2 text-left outline-offset-2 aria-pressed:border-primary aria-pressed:bg-selected aria-pressed:ring-1 aria-pressed:ring-primary"
          data-first-field={at === 0 ? "" : undefined}
          key={name}
          onClick={() => onChange(preset)}
          type="button"
        >
          <span aria-hidden={true} className={`mb-2 flex h-12 w-full flex-col ${sketch.gap}`}>
            {LAST_LINES.map((width) => (
              <span className="flex flex-col gap-1" key={width}>
                <span className={`h-0.75 rounded-full bg-control/50 ${sketch.indent}`} />
                <span className={`h-0.75 rounded-full bg-control/50 ${width}`} />
              </span>
            ))}
          </span>
          <span className="font-semibold">{name}</span>
          <span className="break-keep text-muted text-status">{hint}</span>
        </button>
      ))}
    </fieldset>
  );
}
