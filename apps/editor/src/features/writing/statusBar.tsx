import type { SaveStatus } from "../../contracts.js";
import { formatCount, formatLanguage } from "../../lib/format.js";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Menu, MenuChoices } from "../../ui/menu.js";
import { Tooltip } from "../../ui/tooltip.js";
import { SaveStatusText } from "./saveStatus.js";
import type { WritingWindow } from "./windows.js";

const FONTS = [
  { value: "sans", label: "고딕" },
  { value: "serif", label: "명조" },
] as const;

const BUTTON = "rounded-row px-1 hover:bg-selected data-popup-open:bg-selected";

/** 이보다 길면 한계가 가까운 것을 알린다. 서버는 25만 자까지 받는다. */
const LONG_CHAPTER = 200_000;
const LIMIT = "한 챕터는 25만 자까지입니다.";

interface StatusBarProps {
  status: SaveStatus | null;
  hasLocalBackup: boolean;
  characters: number | null;
  language: string | null;
  isInert: boolean;
  onWindow: (window: WritingWindow) => void;
  onStats: () => void;
}

export function StatusBar({
  status,
  hasLocalBackup,
  characters,
  language,
  isInert,
  onWindow,
  onStats,
}: StatusBarProps) {
  const [font, setFont] = useSetting(MANUSCRIPT_FONT);
  return (
    <footer
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-line border-t bg-panel px-4 py-1 text-muted text-status"
      inert={isInert}
    >
      {status !== null && <SaveStatusText status={status} />}
      {!hasLocalBackup && <span className="text-warning">이 기기에 보관할 수 없음</span>}
      {characters !== null && <Characters count={characters} onStats={onStats} />}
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

/** 말풍선은 버튼에만 붙는다. 누르면 한계까지 남은 양을 보이는 통계가 열린다. */
function Characters({ count, onStats }: { count: number; onStats: () => void }) {
  const text = `${formatCount(count)}자`;
  return count > LONG_CHAPTER ? (
    <Tooltip label={LIMIT}>
      <button className={`${BUTTON} text-warning`} onClick={onStats} type="button">
        {text}
        <span className="sr-only">. {LIMIT}</span>
      </button>
    </Tooltip>
  ) : (
    <span>{text}</span>
  );
}

const labelOf = (font: (typeof FONTS)[number]["value"]): string =>
  FONTS.find(({ value }) => value === font)?.label ?? "";
