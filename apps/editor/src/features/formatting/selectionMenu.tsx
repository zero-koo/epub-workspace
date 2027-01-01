import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  Asterisk,
  Bold,
  ChevronDown,
  Italic,
  Languages,
  Link,
  type LucideIcon,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Underline,
} from "lucide-react";
import type { KeyboardEvent, Ref } from "react";
import { isComposing, shortcutLabel } from "../../lib/shortcuts.js";
import { Button, IconButton } from "../../ui/button.js";
import { Menu, MenuChoices } from "../../ui/menu.js";
import { ALIGNS, type Alignment, alignmentOf, setAlignment } from "./alignment.js";
import { KINDS, kindOf, setKind } from "./blocks.js";
import { Floating } from "./floating.js";
import { footnoteAction, goToBlock, goToReference, insertFootnote } from "./footnotes.js";
import { MarkForm } from "./markForm.js";
import { textIn } from "./markRuns.js";
import { clearMarks, isMarkOn, toggleScript } from "./marks.js";
import { besideSelection, selectionBox, visibleBox } from "./position.js";
import { hrefFrom, linkTarget, rubyTarget, setLink, setRuby } from "./rubyAndLink.js";
import type { MenuStage } from "./useMenuStage.js";

interface PlainMark {
  name: string;
  label: string;
  key: string;
  icon: LucideIcon;
  toggle: (editor: Editor) => boolean;
}

const MARKS: readonly PlainMark[] = [
  {
    name: "bold",
    label: "굵게",
    key: "B",
    icon: Bold,
    toggle: (editor) => editor.commands.toggleBold(),
  },
  {
    name: "italic",
    label: "기울임",
    key: "I",
    icon: Italic,
    toggle: (editor) => editor.commands.toggleItalic(),
  },
  {
    name: "underline",
    label: "밑줄",
    key: "U",
    icon: Underline,
    toggle: (editor) => editor.commands.toggleUnderline(),
  },
  {
    name: "strikethrough",
    label: "취소선",
    key: "⇧X",
    icon: Strikethrough,
    toggle: (editor) => editor.commands.toggleStrike(),
  },
  {
    name: "superscript",
    label: "위첨자",
    key: ".",
    icon: Superscript,
    toggle: (editor) => toggleScript(editor, "superscript"),
  },
  {
    name: "subscript",
    label: "아래첨자",
    key: ",",
    icon: Subscript,
    toggle: (editor) => toggleScript(editor, "subscript"),
  },
];

const ALIGN_ICONS: Record<Alignment | "mixed", LucideIcon> = {
  auto: TextAlignStart,
  left: TextAlignStart,
  center: TextAlignCenter,
  right: TextAlignEnd,
  justify: TextAlignJustify,
  mixed: TextAlignStart,
};

const FOOTNOTE_LABELS = {
  insert: "각주",
  toBlock: "각주로 가기",
  toReference: "각주가 달린 곳으로 가기",
} as const;

const BUTTONS = "button:not(:disabled)";
/** 누른 뒤 초점이 갈 버튼. 끝에서는 처음으로 돈다. */
const STEPS: Partial<Record<string, (index: number, count: number) => number>> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

export interface SelectionMenuProps extends MenuStage {
  editor: Editor;
  ref: Ref<HTMLDivElement>;
}

/** 고른 글의 메뉴(docs/SCREENS.md §9.3). */
export function SelectionMenu({
  editor,
  stage,
  setStage,
  isFocusInside,
  leave,
  ref,
}: SelectionMenuProps) {
  if (stage === "hidden") {
    return null;
  }

  const close = () => {
    setStage("hidden");
    editor.view.focus();
  };
  const isPopup = ({ target, currentTarget }: { target: EventTarget; currentTarget: Element }) =>
    // 문단 종류의 목록은 `body` 에 그려지지만 이벤트는 여기로 올라온다.
    !(target instanceof Node && currentTarget.contains(target));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isPopup(event) || isComposing(event)) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const step = stage === "tools" ? STEPS[event.key] : undefined;
    if (step !== undefined) {
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>(BUTTONS)];
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      buttons[step(index, buttons.length)]?.focus();
    }
  };

  return (
    <Floating
      className="z-30 max-w-[calc(100vw-1rem)] rounded-control border border-line bg-panel p-1 text-text shadow-floating"
      editor={editor}
      place={(size) =>
        besideSelection(selectionBox(editor.view), size, visibleBox(editor.view), {
          // 쓰던 메뉴나 칸을 숨기면 초점과 적던 글을 잃는다.
          isKept: stage !== "tools" || isFocusInside.current,
        })
      }
      ref={ref}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 안의 버튼과 칸에서 올라온 키와 초점을 듣는다 */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: 위와 같다 */}
      <div
        onBlur={({ target }) => {
          // 다른 창이나 탭에 다녀올 때도 오지만, 그때는 초점이 그대로 여기 있다.
          if (target === document.activeElement) {
            return;
          }
          isFocusInside.current = false;
          leave();
        }}
        onFocus={() => {
          isFocusInside.current = true;
        }}
        onKeyDown={onKeyDown}
        onMouseDown={(event) => {
          // 버튼을 눌러도 고른 글과 초점이 원고에 남는다.
          if (!(isPopup(event) || event.target instanceof HTMLInputElement)) {
            event.preventDefault();
          }
        }}
      >
        {stage === "tools" && <Tools editor={editor} setStage={setStage} />}
        {stage === "ruby" && <RubyForm close={close} editor={editor} />}
        {stage === "link" && <LinkForm close={close} editor={editor} />}
      </div>
    </Floating>
  );
}

function Tools({ editor, setStage }: Pick<SelectionMenuProps, "editor" | "setStage">) {
  const now = useEditorState({
    editor,
    selector: () => ({
      kind: kindOf(editor.state),
      alignment: alignmentOf(editor.state),
      hasText: textIn(editor.state.doc, editor.state.selection) !== null,
      marks: MARKS.filter(({ name }) => isMarkOn(editor, name)).map(({ name }) => name),
      ruby: rubyTarget(editor.state),
      link: linkTarget(editor.state),
      footnote: footnoteAction(editor.state),
    }),
  });
  /** 저장 충돌을 푸는 동안처럼 원고를 고칠 수 없을 때는 아무것도 하지 않는다. */
  const edit = (run: () => void) => () => {
    if (editor.isEditable) {
      run();
    }
  };
  const footnote = () => {
    if (now.footnote.kind === "insert") {
      insertFootnote(editor);
    } else if (now.footnote.kind === "toBlock") {
      goToBlock(editor.view, now.footnote.id);
    } else {
      goToReference(editor.view, now.footnote.id);
    }
  };

  return (
    <div aria-label="고른 글의 서식" className="flex flex-wrap items-center gap-1" role="toolbar">
      <Menu
        trigger={
          <Button tabIndex={-1} variant="quiet">
            {KINDS.find(({ value }) => value === now.kind)?.label ?? "여러 종류"}
            <ChevronDown aria-hidden={true} size={16} />
          </Button>
        }
      >
        <MenuChoices
          choices={KINDS}
          label="문단 종류"
          onChange={(kind) => {
            if (kind !== "mixed") {
              edit(() => setKind(editor, kind))();
            }
            editor.view.focus();
          }}
          value={now.kind}
        />
      </Menu>
      <AlignmentMenu
        alignment={now.alignment}
        onChange={(alignment) => {
          edit(() => setAlignment(editor, alignment))();
          editor.view.focus();
        }}
      />
      {MARKS.map(({ name, label, key, icon, toggle }) => (
        <IconButton
          aria-pressed={now.marks.includes(name)}
          icon={icon}
          key={name}
          label={`${label} ${shortcutLabel(key)}`}
          onClick={edit(() => toggle(editor))}
          tabIndex={-1}
        />
      ))}
      <IconButton
        disabled={!now.hasText}
        icon={RemoveFormatting}
        label="글자 서식 지우기"
        onClick={edit(() => clearMarks(editor))}
        tabIndex={-1}
      />
      <IconButton
        aria-pressed={now.ruby?.isOn ?? false}
        disabled={now.ruby === null}
        icon={Languages}
        label="루비"
        onClick={() => setStage("ruby")}
        tabIndex={-1}
      />
      <IconButton
        aria-pressed={now.link?.isOn ?? false}
        disabled={now.link === null}
        icon={Link}
        label={`링크 ${shortcutLabel("K")}`}
        onClick={() => setStage("link")}
        tabIndex={-1}
      />
      <IconButton
        aria-pressed={now.footnote.kind !== "insert"}
        icon={Asterisk}
        label={FOOTNOTE_LABELS[now.footnote.kind]}
        onClick={edit(footnote)}
        tabIndex={-1}
      />
    </div>
  );
}

interface AlignmentMenuProps {
  alignment: Alignment | "mixed" | null;
  onChange: (alignment: Alignment) => void;
}

/** 이미지의 캡션에는 정렬할 문단이 없다. */
function AlignmentMenu({ alignment, onChange }: AlignmentMenuProps) {
  const value = alignment ?? "auto";
  return (
    <Menu
      trigger={
        <IconButton
          disabled={alignment === null}
          icon={ALIGN_ICONS[value]}
          label={`정렬: ${ALIGNS.find((one) => one.value === value)?.label ?? "여러 가지"}`}
          tabIndex={-1}
        />
      }
    >
      <MenuChoices
        choices={ALIGNS}
        label="정렬"
        onChange={(next) => {
          if (next !== "mixed") {
            onChange(next);
          }
        }}
        value={value}
      />
    </Menu>
  );
}

interface FormProps {
  editor: Editor;
  /** 메뉴를 닫고 원고로 돌아간다. */
  close: () => void;
}

function RubyForm({ editor, close }: FormProps) {
  return (
    <MarkForm
      label="읽기(예: 무림)"
      onSubmit={(reading) => {
        if (!editor.isEditable) {
          return null;
        }
        setRuby(editor, reading);
        close();
        return null;
      }}
      target={rubyTarget(editor.state)}
    />
  );
}

function LinkForm({ editor, close }: FormProps) {
  return (
    <MarkForm
      inputMode="url"
      label="주소"
      onSubmit={(address) => {
        const href = address.trim() === "" ? "" : hrefFrom(address);
        if (href === null) {
          return "웹 주소나 메일 주소만 넣을 수 있습니다.";
        }
        if (!editor.isEditable) {
          return null;
        }
        setLink(editor, href === "" ? null : href);
        close();
        return null;
      }}
      target={linkTarget(editor.state)}
    />
  );
}
