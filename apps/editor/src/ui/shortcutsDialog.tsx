import { shortcutLabel } from "../lib/shortcuts.js";
import { Dialog } from "./dialog.js";

/** docs/SCREENS.md §3.5 의 표. */
const SHORTCUTS: readonly { key: string; does: string }[] = [
  { key: "S", does: "바로 저장" },
  { key: "F", does: "찾기와 바꾸기" },
  { key: "\\", does: "미리보기 켜고 끄기" },
  { key: "B", does: "굵게" },
  { key: "I", does: "기울임" },
  { key: "U", does: "밑줄" },
  { key: "⇧X", does: "취소선" },
  { key: ".", does: "위첨자" },
  { key: ",", does: "아래첨자" },
  { key: "K", does: "링크" },
  { key: "Enter", does: "커서 자리에서 챕터 나누기" },
  { key: "Z", does: "되돌리기" },
  { key: "⇧Z", does: "다시 하기" },
];

export interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

/** 단축키 표. 집필 화면의 상태 줄과 계정 메뉴가 연다. */
export function ShortcutsDialog(props: ShortcutsDialogProps) {
  return (
    <Dialog {...props} title="단축키">
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2">
        {SHORTCUTS.map(({ key, does }) => (
          <div className="contents" key={does}>
            <dt>{does}</dt>
            <dd className="text-muted">{shortcutLabel(key)}</dd>
          </div>
        ))}
        <dt>커서 자리의 메뉴로 초점 옮기기</dt>
        <dd className="text-muted">Alt+F10</dd>
      </dl>
    </Dialog>
  );
}
