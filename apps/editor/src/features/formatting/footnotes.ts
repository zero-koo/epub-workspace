/** 각주를 넣고, 짝을 지키고, 참조와 블록을 오가는 일(docs/SCREENS.md §9.2, docs/ARCHITECTURE.md §5.4). */

import { type Editor, Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { type EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { withFootnotes, withoutFootnotes } from "./footnoteClipboard.js";
import {
  blockPositionFor,
  dropOrphans,
  isNumber,
  joinRepeated,
  newId,
  numberAt,
  pairsIn,
  type Reference,
  reorder,
  repairPairs,
  withoutBlocks,
} from "./footnotePairs.js";
import { markRunsAt, textIn } from "./markRuns.js";
import { markType, nodeType } from "./schema.js";

/** 되돌리기와 서버에서 온 글은 이미 짝이 맞는 문서다. 번호까지 고치면 되돌린 것이 되돌리기 전과 달라진다. */
const isEdit = (tr: Transaction): boolean =>
  tr.docChanged && tr.getMeta("addToHistory") !== false && !isHistoryTransaction(tr);

function keepPaired(
  transactions: readonly Transaction[],
  before: EditorState,
  after: EditorState,
  arriving: Map<string, Node>,
): Transaction | null {
  if (!transactions.some(({ docChanged }) => docChanged)) {
    return null;
  }
  const { tr } = after;
  const isEdited = transactions.some(isEdit);
  repairPairs(tr, arriving);
  if (isEdited) {
    joinRepeated(tr, before.doc);
    dropOrphans(tr, before.doc);
    reorder(tr, before.doc);
  }
  arriving.clear();
  return tr.docChanged ? tr : null;
}

export const Footnotes = Extension.create({
  name: "footnotes",
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => deleteReference(editor, "before"),
      Delete: ({ editor }) => deleteReference(editor, "after"),
      Enter: ({ editor }) => splitInBlock(editor),
    };
  },
  addProseMirrorPlugins() {
    /** 붙여 넣는 글과 함께 온 각주 블록. 바로 뒤의 `appendTransaction` 이 챕터 끝에 놓는다. */
    const arriving = new Map<string, Node>();
    return [
      new Plugin({
        appendTransaction: (transactions, before, after) =>
          keepPaired(transactions, before, after, arriving),
        props: {
          transformCopied: (slice, view) => withFootnotes(slice, view.state.doc),
          transformPasted: (slice, view) => withoutFootnotes(slice, view.state.doc, arriving),
          decorations: ({ doc }) => numbersOnBlocks(doc),
          handleClick: (view, _position, event) => followReference(view, event),
        },
      }),
    ];
  },
});

/** 블록 앞의 번호. 누르면 참조로 간다. 키보드로는 고른 글의 메뉴에서 간다. */
function numbersOnBlocks(doc: Node): DecorationSet {
  const { references, blocks } = pairsIn(doc);
  const labels = new Map(references.toReversed().map(({ id, text }) => [id, text]));
  return DecorationSet.create(
    doc,
    blocks.flatMap(({ id, position }) => {
      const label = labels.get(id);
      return label === undefined
        ? []
        : [
            Decoration.widget(position + 1, (view) => numberButton(view, id, label), {
              key: `${id} ${label}`,
              side: -1,
              ignoreSelection: true,
              stopEvent: () => true,
            }),
          ];
    }),
  );
}

function numberButton(view: EditorView, id: string, label: string): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.tabIndex = -1;
  button.contentEditable = "false";
  button.className = "footnote-number";
  button.textContent = label;
  button.setAttribute("aria-label", `각주 ${label}, 본문의 자리로 가기`);
  button.addEventListener("click", () => goToReference(view, id));
  return button;
}

function followReference(view: EditorView, { target }: MouseEvent): boolean {
  const reference = target instanceof Element && target.closest<HTMLElement>("sup[data-footnote]");
  return reference ? goToBlock(view, reference.dataset.footnote ?? "") : false;
}

export function goToBlock(view: EditorView, id: string): boolean {
  const block = pairsIn(view.state.doc).blocks.find((one) => one.id === id);
  if (block === undefined) {
    return false;
  }
  moveCursor(view, block.position + 1);
  return true;
}

export function goToReference(view: EditorView, id: string): void {
  const reference = pairsIn(view.state.doc).references.find((one) => one.id === id);
  if (reference !== undefined) {
    moveCursor(view, reference.to);
  }
}

function moveCursor(view: EditorView, position: number): void {
  const { tr } = view.state;
  const selection = TextSelection.near(tr.doc.resolve(position));
  view.dispatch(tr.setSelection(selection).scrollIntoView());
  view.focus();
}

/** 지금 자리에서 각주 버튼이 할 일. */
export type FootnoteAction =
  | { kind: "insert" }
  /** 참조를 골랐다. */
  | { kind: "toBlock"; id: string }
  /** 각주 블록 안이다. 각주 안에는 각주를 넣지 않는다. */
  | { kind: "toReference"; id: string };

export function footnoteAction({ doc, schema, selection }: EditorState): FootnoteAction {
  const block = selection.$from.depth > 0 ? selection.$from.node(1) : null;
  if (block?.type.name === "footnote_block") {
    return { kind: "toReference", id: String(block.attrs.id) };
  }
  const [reference] = markRunsAt(doc, markType(schema, "footnote"), selection);
  return reference === undefined
    ? { kind: "insert" }
    : { kind: "toBlock", id: String(reference.mark.attrs.id) };
}

/** 고른 글 바로 뒤에 참조를 넣고 새 각주 블록으로 커서를 옮긴다. */
export function insertFootnote(editor: Editor): void {
  const { state, view } = editor;
  const { doc, schema, selection, tr } = state;
  const range = withoutBlocks(doc, selection);
  const position = afterMarks(state, textIn(doc, range)?.to ?? range.to);
  if (!doc.resolve(position).parent.inlineContent) {
    return;
  }
  const id = newId();
  const reference = schema.text(numberAt(doc, position), [
    markType(schema, "footnote").create({ id }),
  ]);
  const paragraph = nodeType(schema, "paragraph").create();
  const blockAt = blockPositionFor(doc, position) + reference.nodeSize;
  tr.insert(position, reference);
  tr.insert(blockAt, nodeType(schema, "footnote_block").create({ id }, paragraph));
  tr.setSelection(TextSelection.create(tr.doc, blockAt + 2)).scrollIntoView();
  view.dispatch(tr);
  view.focus();
}

/** 루비나 링크의 가운데에 넣으면 둘로 갈라진다. 끝나는 데까지 뒤로 간다. */
function afterMarks({ doc, schema }: EditorState, position: number): number {
  const ends = (["ruby", "link", "footnote"] as const).flatMap((name) =>
    markRunsAt(doc, markType(schema, name), { from: position, to: position })
      .filter(({ from }) => from < position)
      .map(({ to }) => to),
  );
  return Math.max(position, ...ends);
}

/** 번호는 글자가 여럿이어도(`12`) 한 번에 지운다. 하나만 지우면 다른 번호가 된다. 원본의 표시는 보통 글처럼 지운다. */
function deleteReference({ state, view }: Editor, side: "before" | "after"): boolean {
  const { empty, from } = state.selection;
  const isBeside = (one: Reference) =>
    isNumber(one) &&
    (side === "before" ? one.from < from && from <= one.to : one.from <= from && from < one.to);
  const reference = empty && pairsIn(state.doc).references.find(isBeside);
  if (!reference) {
    return false;
  }
  view.dispatch(state.tr.delete(reference.from, reference.to).scrollIntoView());
  return true;
}

/** ProseMirror 는 빈 문단의 `Enter` 에서 감싼 블록을 둘로 가른다. 각주가 갈라지면 뒤의 것이 짝을 잃는다. */
function splitInBlock({ state, commands }: Editor): boolean {
  const { $from, empty } = state.selection;
  const isEmptyInBlock =
    empty &&
    $from.depth === 2 &&
    $from.node(1).type.name === "footnote_block" &&
    $from.parent.content.size === 0;
  return isEmptyInBlock && commands.splitBlock();
}
