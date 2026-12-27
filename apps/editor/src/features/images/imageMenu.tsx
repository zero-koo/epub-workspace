import type { Editor } from "@tiptap/core";
import { BubbleMenu } from "@tiptap/react/menus";
import { type KeyboardEvent, useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { isComposing } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { TextField } from "../../ui/field.js";
import { enterCaption } from "./imageKeys.js";
import { selectedImage, setAlt } from "./placement.js";

/** 고른 이미지의 메뉴(docs/SCREENS.md §9.2). `Tab` 이나 `Alt+F10` 으로 들어가고 `Esc` 로 원고에 돌아온다. */
export function ImageMenu({ editor }: { editor: Editor }) {
  const image = useSelectedImage(editor);
  const altRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const { imageEditing } = editor.storage;
    imageEditing.openMenu = () => {
      altRef.current?.focus();
      return altRef.current !== null;
    };
    return () => {
      imageEditing.openMenu = () => false;
    };
  }, [editor]);

  // TipTap 이 주는 이벤트에서 `key` 를 읽으면 던진다. 원래 이벤트를 읽는다.
  const onKeyDown = ({ nativeEvent }: KeyboardEvent) => {
    const { key, target } = nativeEvent;
    const isDone = key === "Escape" || (key === "Enter" && target === altRef.current);
    if (isDone && !isComposing(nativeEvent)) {
      nativeEvent.preventDefault();
      editor.commands.focus();
    }
  };

  return (
    <BubbleMenu
      aria-label="고른 이미지"
      className="z-10 w-80 max-w-[calc(100vw-2rem)] rounded-panel border border-line bg-panel p-4 font-sans text-text text-ui shadow-floating"
      editor={editor}
      onKeyDown={onKeyDown}
      options={PLACED_BELOW}
      pluginKey="imageMenu"
      role="group"
      shouldShow={shouldShow}
      updateDelay={0}
    >
      {image !== null && (
        <div className="flex flex-col gap-3">
          <TextField
            hint="이미지를 볼 수 없을 때 대신 읽는 글입니다."
            label="이미지 설명"
            onChange={(alt) => setAlt(editor, alt)}
            ref={altRef}
            value={String(image.attrs.alt)}
          />
          <div>
            <Button onClick={() => enterCaption(editor)}>
              {image.childCount === 0 ? "캡션 쓰기" : "캡션 고치기"}
            </Button>
          </div>
        </div>
      )}
    </BubbleMenu>
  );
}

const PLACED_BELOW = { placement: "bottom", offset: 8 } as const;

type ShouldShow = NonNullable<Parameters<typeof BubbleMenu>[0]["shouldShow"]>;

const shouldShow: ShouldShow = ({ editor, view, state, element }) =>
  selectedImage(state) !== null &&
  editor.isEditable &&
  (view.hasFocus() || element.contains(document.activeElement));

function useSelectedImage(editor: Editor) {
  const subscribe = useCallback(
    (listener: () => void) => {
      editor.on("transaction", listener);
      return () => {
        editor.off("transaction", listener);
      };
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, () => selectedImage(editor.state));
}
