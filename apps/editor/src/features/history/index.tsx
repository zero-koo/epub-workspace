import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookSession, ChapterSession, PanelProps } from "../../contracts.js";
import { notify } from "../../ui/notices.js";
import { useOpenings } from "../../ui/useOpenings.js";
import { HistoryWindow } from "./historyWindow.js";
import { useHold } from "./hold.js";
import { KeepDialog } from "./keepDialog.js";

export interface HistoryProps extends PanelProps {
  book: BookSession;
  /** 지금 연 챕터가 아닐 수 있다. */
  chapterId: Id<"chapters">;
}

/** 버전 기록(docs/SCREENS.md §12). */
export function History(props: HistoryProps) {
  const openings = useOpenings(props.open);
  return openings > 0 && <HistoryWindow {...props} key={openings} />;
}

export interface KeepVersionProps extends PanelProps {
  book: BookSession;
}

/** 메모를 붙여 기록을 남기는 창. 저장 상태 메뉴의 「기록 남기기…」가 연다(docs/SCREENS.md §12). */
export function KeepVersion(props: KeepVersionProps) {
  const openings = useOpenings(props.open);
  const { current } = props.book;
  return openings > 0 && current !== null ? (
    <KeepCurrent {...props} current={current} key={openings} />
  ) : null;
}

function KeepCurrent({
  book,
  current,
  open,
  onClose,
}: KeepVersionProps & { current: ChapterSession }) {
  const { chapterId, baseVersion } = current;
  const hold = useHold(book, chapterId, open);
  return (
    <KeepDialog
      chapterId={chapterId}
      hold={hold}
      onClose={onClose}
      onKept={() => {
        if (hold?.isReleased() === false) {
          onClose();
        }
        notify("기록을 남겼습니다.");
      }}
      open={open}
      seen={baseVersion}
    />
  );
}
