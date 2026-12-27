import type { SaveStatus } from "../../contracts.js";
import { formatCount, formatLanguage } from "../../lib/format.js";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Menu, MenuChoices } from "../../ui/menu.js";
import { SaveStatusText } from "./saveStatus.js";
import type { WritingWindow } from "./windows.js";

const FONTS = [
  { value: "sans", label: "고딕" },
  { value: "serif", label: "명조" },
] as const;

const BUTTON = "rounded-row px-1 hover:bg-selected data-popup-open:bg-selected";

interface StatusBarProps {
  status: SaveStatus | null;
  hasLocalBackup: boolean;
  characters: number | null;
  language: string | null;
  isInert: boolean;
  onWindow: (window: WritingWindow) => void;
}

export function StatusBar({
  status,
  hasLocalBackup,
  characters,
  language,
  isInert,
  onWindow,
}: StatusBarProps) {
  const [font, setFont] = useSetting(MANUSCRIPT_FONT);
  return (
    <footer
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-line border-t bg-panel px-4 py-1 text-muted text-status"
      inert={isInert}
    >
      {status !== null && <SaveStatusText status={status} />}
      {!hasLocalBackup && <span className="text-warning">이 기기에 보관할 수 없음</span>}
      {characters !== null && <span>{formatCount(characters)}자</span>}
      {language !== null && (
        <button className={BUTTON} onClick={() => onWindow({ kind: "bookInfo" })} type="button">
          {formatLanguage(language)}
        </button>
      )}
      <span>EPUB 3</span>
      <div className="ml-auto flex items-center gap-2">
        <Menu
          align="end"
          trigger={
            <button aria-label={`원고 글꼴 ${labelOf(font)}`} className={BUTTON} type="button">
              {labelOf(font)}
            </button>
          }
        >
          <MenuChoices
            choices={FONTS}
            label="원고 글꼴. 내보낸 책은 바뀌지 않습니다."
            onChange={setFont}
            value={font}
          />
        </Menu>
        <button className={BUTTON} onClick={() => onWindow({ kind: "shortcuts" })} type="button">
          단축키
        </button>
      </div>
    </footer>
  );
}

const labelOf = (font: (typeof FONTS)[number]["value"]): string =>
  FONTS.find(({ value }) => value === font)?.label ?? "";
