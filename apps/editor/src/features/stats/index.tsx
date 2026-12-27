import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Editor } from "@tiptap/core";
import type { PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { SidePanel } from "../find/sidePanel.js";
import { useDocValue } from "../writing/editorValue.js";
import { type Counts, countsOf } from "./count.js";

/** 한 챕터의 글자 수 상한(docs/REQUIREMENTS.md §7.2). */
export const MAX_CHARACTERS = 250_000;

const ROWS: { key: keyof Counts; label: string }[] = [
  { key: "characters", label: "글자 수(공백 포함)" },
  { key: "charactersWithoutSpaces", label: "글자 수(공백 제외)" },
  { key: "words", label: "단어 수" },
  { key: "paragraphs", label: "문단 수" },
  { key: "images", label: "이미지 수" },
];

export interface StatsProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 통계(docs/SCREENS.md §9.9). */
export function Stats({ open, editor, onClose }: StatsProps) {
  return open ? <StatsPanel editor={editor} onClose={onClose} /> : null;
}

function StatsPanel({ editor, onClose }: Pick<StatsProps, "editor" | "onClose">) {
  const counts = useDocValue(editor, countsOf);
  return (
    <SidePanel
      onClose={onClose}
      onFocusManuscript={() => editor?.commands.focus(null, { scrollIntoView: false })}
      title="통계"
    >
      {counts === null ? (
        <p className="text-muted">본문이 열리면 셉니다.</p>
      ) : (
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
      )}
    </SidePanel>
  );
}
