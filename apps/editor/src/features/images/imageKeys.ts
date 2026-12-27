/** 이미지를 키보드로 고르고, 캡션을 드나든다(docs/SCREENS.md §9.2). */

import type { Editor, KeyboardShortcutCommand } from "@tiptap/core";
import { type EditorState, NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isImage, selectedImage } from "./placement.js";

type Direction = "down" | "left" | "right" | "up";

/** 캡션 안의 커서면 그 이미지의 자리. */
export function captionedImage({ selection }: EditorState): number | null {
  const { $from, $to } = selection;
  return selection instanceof TextSelection && $from.sameParent($to) && isImage($from.parent)
    ? $from.before()
    : null;
}

export function selectImage(view: EditorView, position: number): void {
  const { tr } = view.state;
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, position)).scrollIntoView());
}

/** 화살표가 이미지에 닿으면 이미지를 고른다. 그대로 두면 커서가 보이지 않는 빈 캡션으로 들어간다. */
function moveToImage(view: EditorView, direction: Direction): boolean {
  const { state } = view;
  const { selection } = state;
  const step = direction === "down" || direction === "right" ? 1 : -1;
  const isInText = selection instanceof TextSelection;
  if (isInText && !(selection.empty && view.endOfTextblock(direction))) {
    return false;
  }
  const caption = captionedImage(state);
  if (caption !== null && step === -1) {
    selectImage(view, caption);
    return true;
  }
  const { $from, $to } = selection;
  const $edge = step === 1 ? $to : $from;
  const blockEdge = () => (step === 1 ? $edge.after() : $edge.before());
  const next = Selection.findFrom(isInText ? state.doc.resolve(blockEdge()) : $edge, step);
  if (next === null || !isImage(next.$from.parent)) {
    return false;
  }
  selectImage(view, next.$from.before());
  return true;
}

/** 캡션의 `Enter` 는 이미지 아래의 새 문단으로 간다. */
function leaveCaption(editor: Editor): boolean {
  const position = captionedImage(editor.state);
  if (position === null) {
    return false;
  }
  const { tr, schema } = editor.state;
  const paragraph = schema.nodes.paragraph?.create();
  const end = position + (tr.doc.nodeAt(position)?.nodeSize ?? 0);
  if (paragraph === undefined) {
    return false;
  }
  tr.insert(end, paragraph);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
  return true;
}

/** 이미지의 캡션 끝에 커서를 둔다. */
export function enterCaption(editor: Editor): void {
  const { state } = editor;
  if (selectedImage(state) !== null) {
    const { tr } = state;
    tr.setSelection(TextSelection.create(tr.doc, state.selection.to - 1));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  }
}

const move =
  (direction: Direction): KeyboardShortcutCommand =>
  ({ editor }) =>
    moveToImage(editor.view, direction);

const backToImage: KeyboardShortcutCommand = ({ editor }) => {
  const position = captionedImage(editor.state);
  if (position !== null) {
    selectImage(editor.view, position);
  }
  return position !== null;
};

/** 브라우저에 맡기면 캡션이 이웃한 문단과 합쳐진다. */
const stayInCaption =
  (isAtEdge: (selection: Selection) => boolean, leave: KeyboardShortcutCommand) =>
  (props: Parameters<KeyboardShortcutCommand>[0]): boolean => {
    const { selection } = props.editor.state;
    return (
      selection.empty &&
      captionedImage(props.editor.state) !== null &&
      isAtEdge(selection) &&
      leave(props)
    );
  };

export const imageShortcuts = (
  /** 고른 이미지의 메뉴로 초점을 옮긴다. */
  openMenu: () => boolean,
): Record<string, KeyboardShortcutCommand> => ({
  ArrowDown: move("down"),
  ArrowUp: move("up"),
  ArrowLeft: move("left"),
  ArrowRight: move("right"),
  Enter: ({ editor }) => leaveCaption(editor),
  Escape: backToImage,
  Backspace: stayInCaption(({ $from }) => $from.parentOffset === 0, backToImage),
  Delete: stayInCaption(
    ({ $to }) => $to.parentOffset === $to.parent.content.size,
    () => true,
  ),
  "Alt-F10": ({ editor }) => selectedImage(editor.state) !== null && openMenu(),
});
