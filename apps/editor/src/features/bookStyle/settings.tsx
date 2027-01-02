import { type BookStyle, STYLE_RANGES } from "@epub/epub/book-style";
import { type ReactNode, useId } from "react";
import { Segments } from "../../ui/segments.js";
import { Presets } from "./presets.js";

interface SettingsProps {
  style: BookStyle;
  onChange: (style: BookStyle) => void;
}

const lines = (value: number) => (value === 0 ? "없음" : `${value}줄`);

/** 창의 왼쪽. 고른 것을 바로 `onChange` 로 준다. */
export function Settings({ style, onChange }: SettingsProps) {
  const { body, title, sceneBreak } = style;
  const changeBody = (change: Partial<BookStyle["body"]>) =>
    onChange({ ...style, body: { ...body, ...change } });
  const changeTitle = (change: Partial<BookStyle["title"]>) =>
    onChange({ ...style, title: { ...title, ...change } });
  return (
    <>
      <p className="mb-3 text-muted">이 책의 모든 챕터에 적용됩니다.</p>
      <Presets onChange={onChange} style={style} />
      <Section title="본문">
        <Slider
          label="줄 간격"
          onChange={(lineHeight) => changeBody({ lineHeight })}
          range={STYLE_RANGES.lineHeight}
          shown={body.lineHeight.toFixed(1)}
          value={body.lineHeight}
        />
        <Slider
          label="문단 간격"
          onChange={(paragraphGap) => changeBody({ paragraphGap })}
          range={STYLE_RANGES.paragraphGap}
          shown={lines(body.paragraphGap)}
          value={body.paragraphGap}
        />
        <Slider
          label="첫 줄 들여쓰기"
          onChange={(indent) => changeBody({ indent })}
          range={STYLE_RANGES.indent}
          shown={body.indent === 0 ? "없음" : `${body.indent}자`}
          value={body.indent}
        />
        <Choice label="정렬">
          <Segments
            label="정렬"
            onChange={(align) => changeBody({ align })}
            options={[
              { value: "start", label: "앱에 맡김" },
              { value: "left", label: "왼쪽" },
              { value: "justify", label: "양쪽" },
            ]}
            value={body.align}
          />
        </Choice>
      </Section>
      <Section hint="본문에 넣은 「제목 1」에 적용됩니다." title="챕터 제목">
        <Choice label="위치">
          <Segments
            label="위치"
            onChange={(align) => changeTitle({ align })}
            options={[
              { value: "left", label: "왼쪽" },
              { value: "center", label: "가운데" },
            ]}
            value={title.align}
          />
        </Choice>
        <Slider
          label="크기"
          onChange={(size) => changeTitle({ size })}
          range={STYLE_RANGES.size}
          shown={`${Math.round(title.size * 100)}%`}
          value={title.size}
        />
        <Slider
          label="위 여백"
          onChange={(spaceAbove) => changeTitle({ spaceAbove })}
          range={STYLE_RANGES.spaceAbove}
          shown={lines(title.spaceAbove)}
          value={title.spaceAbove}
        />
      </Section>
      <Section title="장면 전환">
        <Choice label="모양">
          <Segments
            label="모양"
            onChange={(next) => onChange({ ...style, sceneBreak: next })}
            options={[
              { value: "line", label: "선" },
              { value: "stars", label: "＊ ＊ ＊" },
              { value: "diamond", label: "◆" },
              { value: "blank", label: "빈 줄" },
            ]}
            value={sceneBreak}
          />
        </Choice>
      </Section>
    </>
  );
}

interface SectionProps {
  title: string;
  hint?: string;
  children: ReactNode;
}

function Section({ title, hint, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-4 border-line border-t pt-4">
      <h3 className="font-semibold" id={id}>
        {title}
      </h3>
      {hint !== undefined && <p className="text-muted text-status">{hint}</p>}
      <div className="mt-2 flex flex-col gap-1">{children}</div>
    </section>
  );
}

const ROW = "grid min-h-9 items-center gap-x-3";

/** `Segments` 가 이름을 읽으므로 보이는 이름은 읽지 않는다. */
function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={`${ROW} sm:grid-cols-[6.5rem_minmax(0,1fr)]`}>
      <span aria-hidden={true}>{label}</span>
      {children}
    </div>
  );
}

interface SliderProps {
  label: string;
  value: number;
  /** 값 대신 보이고 읽는 글. */
  shown: string;
  range: { min: number; max: number; step: number };
  onChange: (value: number) => void;
}

function Slider({ label, value, shown, range, onChange }: SliderProps) {
  const id = useId();
  return (
    <div
      className={`${ROW} grid-cols-[minmax(0,1fr)_3rem] sm:grid-cols-[6.5rem_minmax(0,1fr)_3rem]`}
    >
      <label className="col-span-2 sm:col-span-1" htmlFor={id}>
        {label}
      </label>
      <input
        {...range}
        aria-valuetext={shown}
        className="w-full accent-primary"
        id={id}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        type="range"
        value={value}
      />
      <span aria-hidden={true} className="text-right text-muted">
        {shown}
      </span>
    </div>
  );
}
