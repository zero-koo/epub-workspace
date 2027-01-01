import "./formatting.css";
import type { Editor } from "@tiptap/core";
import { keydownHandler } from "@tiptap/pm/keymap";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { InsertMenu } from "./insertMenu.js";
import { linkTarget } from "./rubyAndLink.js";
import { SelectionMenu } from "./selectionMenu.js";
import { useMenuStage } from "./useMenuStage.js";

export interface FormattingProps {
  editor: Editor;
  /** 이미지 창을 연다(docs/SCREENS.md §14). 없으면 넣기 메뉴에 이미지가 없다. */
  onOpenImages?: (() => void) | undefined;
  /** 커서 자리에서 챕터를 나눈다. 없으면 넣기 메뉴와 단축키에 나누기가 없다. */
  onSplit?: (() => void) | undefined;
}

const KEYS = new PluginKey("formattingKeys");

/** 고른 이미지에는 제 메뉴가 있다(`features/images`). */
const isImageChosen = ({ state }: Editor): boolean => state.selection instanceof NodeSelection;

/** 고른 글의 메뉴와 넣기 메뉴(docs/SCREENS.md §9.2, §9.3). */
export function Formatting({ editor, onOpenImages, onSplit }: FormattingProps) {
  const menu = useMenuStage(editor);
  const menuRef = useRef<HTMLDivElement>(null);
  const insertRef = useRef<HTMLButtonElement>(null);

  /** 빈 문단이면 「+」로, 아니면 메뉴로 간다. 고른 글이 없어도 문단 종류와 각주는 쓸 수 있다. */
  const enter = useEffectEvent(() => {
    if (isImageChosen(editor)) {
      return false;
    }
    if (insertRef.current === null) {
      // 숨은 버튼은 초점을 받지 못한다. 고른 글과 함께 화면 밖으로 밀려난 메뉴면 보이는 자리에 새로 띄운다.
      flushSync(() => menu.setStage("hidden"));
      menu.isFocusInside.current = true;
      flushSync(() => menu.setStage("tools"));
      menuRef.current?.querySelector("button")?.focus();
    } else {
      insertRef.current.focus();
    }
    return true;
  });
  const askLink = useEffectEvent(() => {
    if (!isImageChosen(editor) && linkTarget(editor.state) !== null) {
      // 이 키 바로 뒤에 친 글자가 고른 글을 덮지 않게 칸이 곧바로 초점을 받는다.
      flushSync(() => menu.setStage("link"));
    }
    return true;
  });
  const split = useEffectEvent(() => {
    onSplit?.();
    return onSplit !== undefined;
  });
  const dismiss = useEffectEvent(() => {
    const isShown = menu.stage !== "hidden";
    menu.setStage("hidden");
    return isShown;
  });

  useEffect(() => {
    const handleKeyDown = keydownHandler({
      "Alt-F10": () => enter(),
      "Mod-k": () => askLink(),
      "Mod-Enter": () => split(),
      // biome-ignore lint/correctness/noNestedComponentDefinitions: 컴포넌트가 아니라 `Escape` 키에 할 일이다
      Escape: () => dismiss(),
    });
    editor.registerPlugin(
      new Plugin({ key: KEYS, props: { handleKeyDown } }),
      (plugin, plugins) => [plugin, ...plugins],
    );
    return () => {
      editor.unregisterPlugin(KEYS);
    };
  }, [editor]);

  return (
    <>
      <InsertMenu
        buttonRef={insertRef}
        editor={editor}
        onOpenImages={onOpenImages}
        onSplit={onSplit}
      />
      <SelectionMenu {...menu} editor={editor} ref={menuRef} />
    </>
  );
}
