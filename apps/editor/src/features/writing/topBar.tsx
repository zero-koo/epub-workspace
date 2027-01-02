import { Ellipsis, PanelLeft, Smartphone } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import type { SaveStatus } from "../../contracts.js";
import { shortcutLabel } from "../../lib/shortcuts.js";
import { Button, IconButton } from "../../ui/button.js";
import { Menu, MenuItem } from "../../ui/menu.js";
import { SaveStatusText, saveStatusText } from "./saveStatus.js";
import type { WritingWindow } from "./windows.js";

interface TopBarProps {
  isNarrow: boolean;
  title: string | null;
  status: SaveStatus | null;
  isPreviewOn: boolean;
  onPreview: () => void;
  previewButtonRef: RefObject<HTMLButtonElement | null>;
  onSave: () => void;
  onOpenHistory: () => void;
  onWindow: (window: WritingWindow) => void;
  /** 내보내는 동안 「내보내기」 버튼에 붙는 점. */
  exportingMark: ReactNode;
}

export function TopBar({
  isNarrow,
  title,
  status,
  isPreviewOn,
  onPreview,
  previewButtonRef,
  onSave,
  onOpenHistory,
  onWindow,
  exportingMark,
}: TopBarProps) {
  const openBookInfo = () => onWindow({ kind: "bookInfo" });
  const openBookStyle = () => onWindow({ kind: "bookStyle" });
  const openExport = () => onWindow({ kind: "export" });
  return (
    <header className="flex h-13 shrink-0 items-center gap-2 border-line border-b bg-panel px-2">
      {isNarrow ? (
        <IconButton icon={PanelLeft} label="챕터" onClick={() => onWindow({ kind: "chapters" })} />
      ) : null}
      <h1 className="min-w-0 shrink-3 font-semibold">
        {title === null ? (
          <span className="sr-only">책을 불러오는 중</span>
        ) : (
          <button
            className="block max-w-full truncate rounded-control px-2 py-1 hover:bg-selected"
            onClick={openBookInfo}
            type="button"
          >
            {title}
          </button>
        )}
      </h1>
      <SaveMenu
        onKeepVersion={() => onWindow({ kind: "keepVersion" })}
        onOpenHistory={onOpenHistory}
        onSave={onSave}
        status={status}
      />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {isNarrow ? (
          <>
            <IconButton
              aria-pressed={isPreviewOn}
              icon={Smartphone}
              label="미리보기"
              onClick={onPreview}
              ref={previewButtonRef}
            />
            <Menu align="end" trigger={<IconButton icon={Ellipsis} label="더 보기" />}>
              <MenuItem onSelect={openBookInfo}>책 정보</MenuItem>
              <MenuItem onSelect={openBookStyle}>책 스타일</MenuItem>
              <MenuItem onSelect={openExport}>내보내기 {exportingMark}</MenuItem>
            </Menu>
          </>
        ) : (
          <>
            <Button
              aria-pressed={isPreviewOn}
              onClick={onPreview}
              ref={previewButtonRef}
              variant="quiet"
            >
              미리보기
            </Button>
            <Button onClick={openBookInfo} variant="quiet">
              책 정보
            </Button>
            <Button onClick={openBookStyle} variant="quiet">
              책 스타일
            </Button>
            <Button onClick={openExport} variant="primary">
              내보내기 {exportingMark}
            </Button>
          </>
        )}
      </div>
    </header>
  );
}

interface SaveMenuProps {
  status: SaveStatus | null;
  onSave: () => void;
  onKeepVersion: () => void;
  onOpenHistory: () => void;
}

/** 저장 상태는 두 곳에 보이지만 읽어 주는 것은 여기 하나다. */
function SaveMenu({ status, onSave, onKeepVersion, onOpenHistory }: SaveMenuProps) {
  return (
    <>
      <span className="sr-only" role="status">
        {status !== null && saveStatusText(status, Date.now()).text}
      </span>
      {status !== null && (
        <Menu
          trigger={
            <Button variant="quiet">
              <span className="truncate font-normal text-status">
                <SaveStatusText status={status} />
              </span>
            </Button>
          }
        >
          <MenuItem onSelect={onSave} shortcut={shortcutLabel("S")}>
            지금 저장
          </MenuItem>
          <MenuItem onSelect={onKeepVersion}>기록 남기기…</MenuItem>
          <MenuItem onSelect={onOpenHistory}>버전 기록</MenuItem>
        </Menu>
      )}
    </>
  );
}
