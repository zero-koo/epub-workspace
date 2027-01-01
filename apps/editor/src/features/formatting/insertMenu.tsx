import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { Plus } from "lucide-react";
import type { Ref } from "react";
import { shortcutLabel } from "../../lib/shortcuts.js";
import { IconButton } from "../../ui/button.js";
import { Menu, MenuItem, MenuSeparator } from "../../ui/menu.js";
import { emptyParagraph, INSERTS } from "./blocks.js";
import { Floating } from "./floating.js";
import { besideParagraph, visibleBox } from "./position.js";

export interface InsertMenuProps {
  editor: Editor;
  /** 이미지 창을 연다. 없으면 이미지를 메뉴에 두지 않는다. */
  onOpenImages: (() => void) | undefined;
  /** 없으면 나누기를 메뉴에 두지 않는다. */
  onSplit: (() => void) | undefined;
  buttonRef: Ref<HTMLButtonElement>;
}

/** 빈 문단 왼쪽의 「+」(docs/SCREENS.md §9.2). */
export function InsertMenu({ editor, onOpenImages, onSplit, buttonRef }: InsertMenuProps) {
  const position = useEditorState({
    editor,
    selector: () => (editor.isEditable ? emptyParagraph(editor.state) : null),
  });
  if (position === null) {
    return null;
  }

  const insert = (run: (editor: Editor) => void) => {
    if (editor.isEditable) {
      run(editor);
    }
    editor.view.focus();
  };
  return (
    <Floating
      className="z-10"
      editor={editor}
      place={(size) => {
        const paragraph = editor.view.nodeDOM(position);
        return paragraph instanceof HTMLElement
          ? besideParagraph(paragraph.getBoundingClientRect(), size, visibleBox(editor.view))
          : null;
      }}
    >
      <Menu
        trigger={
          <IconButton
            icon={Plus}
            label="넣기"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                editor.view.focus();
              }
            }}
            ref={buttonRef}
          />
        }
      >
        {onOpenImages !== undefined && <MenuItem onSelect={onOpenImages}>이미지</MenuItem>}
        {INSERTS.map(({ label, mark, insert: run }) => (
          <MenuItem key={label} onSelect={() => insert(run)} shortcut={mark}>
            {label}
          </MenuItem>
        ))}
        {onSplit !== undefined && (
          <>
            <MenuSeparator />
            <MenuItem onSelect={() => insert(onSplit)} shortcut={shortcutLabel("Enter")}>
              여기서 챕터 나누기
            </MenuItem>
          </>
        )}
      </Menu>
    </Floating>
  );
}
