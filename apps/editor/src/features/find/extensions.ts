import { type Editor, Extension, type Extensions } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { type FoldedText, foldText, type Range, rangesOf } from "./foldedText.js";

/** 원고에서 찾은 것. 저장되는 문서에는 들어가지 않는다. */
export interface Found {
  /** `foldText` 로 맞춘 찾는 말. 비어 있으면 찾지 않는다. */
  query: string;
  /** 찾은 자리. 문서의 순서대로다. */
  matches: readonly Range[];
  /** 지금 보는 자리의 번호. 찾은 것이 없으면 -1 이다. */
  current: number;
  marks: DecorationSet;
}

type Action = { kind: "search"; query: string } | { kind: "step"; by: 1 | -1 };

const NOTHING: Found = { query: "", matches: [], current: -1, marks: DecorationSet.empty };

const FOUND = "bg-found";
/** 색만으로 알리지 않게 밑줄을 함께 둔다. 막대에 붙어 멈추지 않게 위아래를 띄운다. */
const FOUND_CURRENT =
  "scroll-my-16 border-on-found-current border-b-2 bg-found-current text-on-found-current";

const found = new PluginKey<Found>("found");

const plugin = () =>
  new Plugin<Found>({
    key: found,
    state: {
      init: () => NOTHING,
      apply: (tr, before) => {
        const action: Action | undefined = tr.getMeta(found);
        const seen = before.matches[before.current]?.from ?? tr.selection.from;
        switch (action?.kind) {
          case "search":
            // 처음에는 커서부터, 찾는 말을 고치는 동안에는 보던 자리부터 찾는다.
            return action.query === before.query ? before : search(tr.doc, action.query, seen);
          case "step":
            return step(tr.doc, before, action.by);
          default:
            return tr.docChanged && before.query !== ""
              ? search(tr.doc, before.query, tr.mapping.map(seen))
              : before;
        }
      },
    },
    props: { decorations: (state) => found.getState(state)?.marks },
  });

/** `near` 와 그 뒤에서 처음 찾은 자리를 본다. 뒤에 없으면 맨 앞이다. */
function search(doc: Node, query: string, near: number): Found {
  if (query === "") {
    return NOTHING;
  }
  const matches = matchesOf(doc, query);
  const next = matches.findIndex(({ from }) => from >= near);
  return mark(doc, { query, matches, current: next === -1 && matches.length > 0 ? 0 : next });
}

function step(doc: Node, before: Found, by: 1 | -1): Found {
  const count = before.matches.length;
  return count === 0
    ? before
    : mark(doc, { ...before, current: (before.current + by + count) % count });
}

function mark(doc: Node, { query, matches, current }: Omit<Found, "marks">): Found {
  const marks = matches.map(({ from, to }, index) =>
    Decoration.inline(from, to, { class: index === current ? FOUND_CURRENT : FOUND }),
  );
  return { query, matches, current, marks: DecorationSet.create(doc, marks) };
}

/** ProseMirror 는 바뀌지 않은 노드를 그대로 쓴다. 고친 문단만 다시 맞춘다. */
const foldedBlocks = new WeakMap<Node, FoldedText>();

function matchesOf(doc: Node, query: string): Range[] {
  const matches: Range[] = [];
  doc.descendants((block, position) => {
    if (!block.isTextblock) {
      return true;
    }
    let folded = foldedBlocks.get(block);
    if (folded === undefined) {
      // 마크는 텍스트 노드를 나눌 뿐이라 이어 읽는다. 줄바꿈도 한 자리라 글의 자리가 문서의 자리와 나란하다.
      folded = foldText(block.textBetween(0, block.content.size, undefined, "\n"));
      foldedBlocks.set(block, folded);
    }
    const start = position + 1;
    for (const { from, to } of rangesOf(folded, query)) {
      matches.push({ from: start + from, to: start + to });
    }
    return false;
  });
  return matches;
}

const foundIn = (state: EditorState): Found => found.getState(state) ?? NOTHING;

/** 지금 찾은 것. 바뀌지 않았으면 같은 객체다. */
export const foundOf = (editor: Editor): Found => foundIn(editor.state);

/** 찾은 말을 표시한다. 보이는 자리는 옮기지 않는다. */
export function searchFor(editor: Editor, query: string): void {
  const isBlank = query.trim() === "";
  dispatch(editor, { kind: "search", query: isBlank ? "" : foldText(query).text });
}

export function clearSearch(editor: Editor): void {
  if (!editor.isDestroyed) {
    searchFor(editor, "");
  }
}

/** 다음이나 앞의 찾은 자리로 간다. 끝에서는 처음으로 돈다. */
export function stepTo(editor: Editor, by: 1 | -1): void {
  dispatch(editor, { kind: "step", by });
  showCurrent(editor);
}

/** 지금 자리를 보이고 커서를 그 뒤에 둔다. 원고로 돌아가면 거기서부터 고친다. 초점은 옮기지 않는다. */
export function showCurrent(editor: Editor): void {
  const { matches, current } = foundOf(editor);
  const match = matches[current];
  if (match === undefined) {
    return;
  }
  const { state, view } = editor;
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, match.to)));
  // ProseMirror 의 `scrollIntoView` 는 원고에 초점이 있을 때만 움직인다.
  const { node } = view.domAtPos(match.from, 1);
  const element = node instanceof Element ? node : node.parentElement;
  element?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function dispatch({ state, view }: Editor, action: Action): void {
  view.dispatch(state.tr.setMeta(found, action));
}

export const findExtensions: Extensions = [
  Extension.create({ name: "find", addProseMirrorPlugins: () => [plugin()] }),
];
