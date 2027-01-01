import { Ellipsis } from "lucide-react";
import { IconButton } from "../../ui/button.js";
import { Menu, MenuItem, MenuSeparator } from "../../ui/menu.js";
import type { Clip, ClipBody } from "./clip.js";

/** 미리 보일 글자 수. 나머지는 한 줄에 들어가지 않는다. */
const PREVIEW_LENGTH = 60;

export interface ClipCardProps {
  clip: Clip;
  isDisabled: boolean;
  onInsert: () => void;
  onRename: () => void;
  onReplace: () => void;
  onRemove: () => void;
}

/** 상용구 하나. 누르면 들어가고, 고치고 지우는 일은 「더 보기」에 있다. */
export function ClipCard({
  clip: { stored, body },
  isDisabled,
  onInsert,
  onRename,
  onReplace,
  onRemove,
}: ClipCardProps) {
  return (
    <li className="group flex items-center rounded-control border border-control bg-bg pr-1">
      <button
        className="flex min-w-0 flex-1 flex-col rounded-control px-3 py-2 text-left not-disabled:hover:bg-selected disabled:text-muted"
        disabled={isDisabled || body.kind !== "ready"}
        onClick={onInsert}
        onMouseDown={(event) => event.preventDefault()}
        type="button"
      >
        <span className="w-full truncate font-semibold">{stored.name}</span>
        <span
          className={`w-full text-muted text-status ${body.kind === "ready" ? "truncate" : ""}`}
        >
          {previewOf(body)}
        </span>
      </button>
      <span className="shrink-0 opacity-0 focus-within:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
        <Menu align="end" trigger={<IconButton icon={Ellipsis} label={`${stored.name} 더 보기`} />}>
          <MenuItem onSelect={onRename}>이름 바꾸기</MenuItem>
          <MenuItem onSelect={onReplace}>고른 글로 바꾸기</MenuItem>
          <MenuSeparator />
          <MenuItem isDanger={true} onSelect={onRemove}>
            지우기
          </MenuItem>
        </Menu>
      </span>
    </li>
  );
}

function previewOf(body: ClipBody): string {
  switch (body.kind) {
    case "ready":
      return Array.from(body.text).slice(0, PREVIEW_LENGTH).join("");
    case "newer":
      return "새 버전의 편집기에서 저장했습니다. 새로고침하면 쓸 수 있습니다.";
    case "broken":
      return "읽을 수 없는 상용구입니다.";
  }
}
