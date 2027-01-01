import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import type { SaveStatus } from "../../contracts.js";
import { type Layout, useLayout } from "../../lib/layout.js";
import { PREVIEW, useSetting } from "../../lib/settings.js";
import { isComposing, useShortcuts } from "../../lib/shortcuts.js";
import { Drawer } from "../../ui/dialog.js";
import { SkipLinks } from "../../ui/skipLinks.js";
import { Rail } from "./rail.js";
import { StatusBar } from "./statusBar.js";
import { TopBar } from "./topBar.js";
import type { SidePanel, WritingWindow } from "./windows.js";

const MANUSCRIPT = "manuscript";
const CHAPTERS = "chapters";
const PREVIEW_PANE = "preview";

export interface WritingFrameProps {
  /** 아직 받지 못했으면 `null` 이다. */
  book: { title: string; language: string } | null;
  /** 열려 있는 챕터의 저장 상태. 챕터가 없으면 `null` 이고 저장도 할 수 없다. */
  status: SaveStatus | null;
  hasLocalBackup: boolean;
  /** 열려 있는 챕터의 글자 수. */
  characters: number | null;
  window: WritingWindow | null;
  onWindow: (window: WritingWindow | null) => void;
  side: SidePanel | null;
  onSide: (side: SidePanel | null) => void;
  onSave: () => void;
  onOpenHistory: () => void;
  chapters: ReactNode;
  manuscript: ReactNode;
  preview: ReactNode;
  /** 찾기, 상용구, 통계. 닫혀 있으면 아무것도 그리지 않는다. */
  sidePanels: ReactNode;
  /** 내보내는 동안 위 막대에 붙는 점. */
  exportingMark?: ReactNode;
}

/** 집필 화면의 배치(docs/SCREENS.md §9.1, §3.6). 안에 무엇이 오는지는 모른다. */
export function WritingFrame(props: WritingFrameProps) {
  const { window, onWindow, side, onSide, onSave } = props;
  const layout = useLayout();
  const isNarrow = layout === "narrow";
  const [preview, setPreview] = useSetting(PREVIEW);
  // 덮는 미리보기와 옆 창은 함께 들어갈 자리가 없다. 나중에 연 것을 보인다.
  const isPreviewOn = preview === "on" && (layout === "wide" || side === null);
  const previewButtonRef = useRef<HTMLButtonElement>(null);
  const togglePreview = () => {
    if (!isPreviewOn && layout !== "wide") {
      onSide(null);
    }
    // 곧 사라지거나 가려질 곳에 초점을 남기지 않는다.
    const active = document.activeElement;
    const isLeaving = isPreviewOn
      ? active?.closest(`#${PREVIEW_PANE}`)
      : isNarrow && active?.closest(`#${MANUSCRIPT}`);
    if (isLeaving) {
      previewButtonRef.current?.focus();
    }
    setPreview(isPreviewOn ? "off" : "on");
  };

  useShortcuts({
    s: onSave,
    f: () => onSide("find"),
    "\\": togglePreview,
  });

  const isCovered = isNarrow && isPreviewOn;
  const rail = (
    <Rail
      isHorizontal={isNarrow}
      onImages={() => onWindow({ kind: "images" })}
      onSide={(panel) => {
        onWindow(null);
        onSide(panel === side ? null : panel);
      }}
      side={side}
    />
  );
  const previewPane = isPreviewOn && (
    <PreviewPane layout={layout} onClose={togglePreview}>
      {props.preview}
    </PreviewPane>
  );

  return (
    // 왼쪽 가장자리는 책등이다.
    <div
      className="flex min-h-0 flex-1 flex-col border-primary border-l-4 md:border-l-10"
      data-fills-window=""
    >
      <SkipLinks
        links={[
          isCovered
            ? { id: PREVIEW_PANE, label: "미리보기로 건너뛰기" }
            : { id: MANUSCRIPT, label: "원고로 건너뛰기" },
          ...(isNarrow ? [] : [{ id: CHAPTERS, label: "챕터 목록으로 건너뛰기" }]),
        ]}
      />
      <TopBar
        exportingMark={props.exportingMark}
        isNarrow={isNarrow}
        isPreviewOn={isPreviewOn}
        onOpenHistory={props.onOpenHistory}
        onPreview={togglePreview}
        onSave={onSave}
        onWindow={onWindow}
        previewButtonRef={previewButtonRef}
        status={props.status}
        title={props.book?.title ?? null}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          className={`relative flex min-h-0 flex-1 ${isNarrow ? "flex-col" : ""}`}
          inert={isCovered}
        >
          {!isNarrow && rail}
          <div
            className={`shrink-0 overflow-y-auto border-line bg-panel empty:hidden ${isNarrow ? "max-h-1/2 border-b" : "w-80 border-r"}`}
          >
            {props.sidePanels}
          </div>
          {!isNarrow && (
            <nav
              aria-label="챕터"
              className="flex w-55 shrink-0 flex-col overflow-y-auto border-line border-r bg-panel"
              id={CHAPTERS}
              tabIndex={-1}
            >
              {props.chapters}
            </nav>
          )}
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto" id={MANUSCRIPT} tabIndex={-1}>
            {props.manuscript}
          </main>
          {!isNarrow && previewPane}
        </div>
        <StatusBar
          characters={props.characters}
          hasLocalBackup={props.hasLocalBackup}
          isInert={isCovered}
          language={props.book?.language ?? null}
          onStats={() => onSide("stats")}
          onWindow={onWindow}
          status={props.status}
        />
        {isNarrow && previewPane}
      </div>
      <Drawer
        isTitleHidden={true}
        onClose={() => onWindow(null)}
        open={isNarrow && window?.kind === "chapters"}
        side="left"
        title="챕터"
      >
        {rail}
        {props.chapters}
      </Drawer>
    </div>
  );
}

const PREVIEW_PLACES: Record<Layout, string> = {
  wide: "w-105 shrink-0 border-line border-l",
  medium: "absolute inset-y-0 right-0 z-10 w-105 border-line border-l shadow-floating",
  narrow: "absolute inset-0 z-10",
};

interface PreviewPaneProps {
  layout: Layout;
  onClose: () => void;
  children: ReactNode;
}

/** 넓은 창에서는 원고 옆에 있고, 좁으면 원고를 덮는다. 덮을 때만 `Esc` 로 닫힌다. */
function PreviewPane({ layout, onClose, children }: PreviewPaneProps) {
  const isOver = layout !== "wide";

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // 위에 뜬 창과 메뉴가 `Esc` 를 쓰면 `preventDefault` 를 부른다.
    if (event.key !== "Escape" || event.defaultPrevented || isComposing(event)) {
      return;
    }
    onClose();
  });
  useEffect(() => {
    if (!isOver) {
      return;
    }
    // 창과 메뉴는 `document` 에서도 듣는다. 그보다 늦게 들어야 이미 쓴 `Esc` 인지 안다.
    globalThis.addEventListener("keydown", onKeyDown);
    return () => globalThis.removeEventListener("keydown", onKeyDown);
  }, [isOver]);

  return (
    <aside
      aria-label="미리보기"
      className={`overflow-y-auto bg-preview ${PREVIEW_PLACES[layout]}`}
      id={PREVIEW_PANE}
      tabIndex={-1}
    >
      {children}
    </aside>
  );
}
