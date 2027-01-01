import type { Editor } from "@tiptap/core";
import { useState } from "react";
import type { PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Segments } from "../../ui/segments.js";
import { SidePanel } from "../find/sidePanel.js";
import { useDocValue } from "../writing/editorValue.js";
import { type Counts, countsOf } from "./count.js";
import { WholeBook, type WholeBookProps } from "./wholeBook.js";

/** 한 챕터의 글자 수 상한(docs/REQUIREMENTS.md §7.2). */
export const MAX_CHARACTERS = 250_000;

const ROWS: { key: keyof Counts; label: string }[] = [
  { key: "characters", label: "글자 수(공백 포함)" },
  { key: "charactersWithoutSpaces", label: "글자 수(공백 제외)" },
  { key: "words", label: "단어 수" },
  { key: "paragraphs", label: "문단 수" },
  { key: "images", label: "이미지 수" },
];

const SCOPES = [
  { value: "chapter", label: "이 챕터" },
  { value: "book", label: "책 전체" },
] as const;

export interface StatsProps extends PanelProps, WholeBookProps {}

/** 통계(docs/SCREENS.md §9.9). */
export function Stats({ open, book, bodies, onClose }: StatsProps) {
  const editor = book.current?.editor ?? null;
  return (
    <SidePanel
      onClose={onClose}
      onFocusManuscript={() => editor?.commands.focus(null, { scrollIntoView: false })}
      open={open}
      title="통계"
    >
      <Scoped bodies={bodies} book={book} />
    </SidePanel>
  );
}

function Scoped({ book, bodies }: WholeBookProps) {
  const [scope, setScope] = useState<"chapter" | "book">("chapter");
  return (
    <>
      <Segments label="셀 곳" onChange={setScope} options={SCOPES} value={scope} />
      {scope === "chapter" ? (
        <Numbers editor={book.current?.editor ?? null} />
      ) : (
        <WholeBook bodies={bodies} book={book} />
      )}
    </>
  );
}

/** 열려 있는 챕터가 없으면 `editor` 가 `null` 이다. */
function Numbers({ editor }: { editor: Editor | null }) {
  const counts = useDocValue(editor, countsOf);
  if (counts === null) {
    return <p className="text-muted">본문이 열리면 셉니다.</p>;
  }
  return (
    <>
      <dl className="flex flex-col gap-2">
        {ROWS.map(({ key, label }) => (
          <div className="flex justify-between gap-4" key={key}>
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium">{formatCount(counts[key])}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-2">
        <ProgressBar
          label="한 챕터의 글자 수"
          ratio={Math.min(1, counts.characters / MAX_CHARACTERS)}
        />
        <p className="text-muted text-status">한 챕터는 25만 자까지입니다</p>
      </div>
    </>
  );
}
