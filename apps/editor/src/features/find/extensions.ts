import { type Editor, Extension, type Extensions } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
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
  /**
   * 찾는 말을 바꾸면 여기부터 다시 찾는다. 작가가 커서를 두었거나 앞뒤로 옮겨 간 자리다. 아직 찾지 않았으면 `null` 이다.
   *
   * 보이는 자리로 대신하면 안 된다. 「봄밤」을 조합하면 「봄」, 「봄ㅂ」, 「봄밤」을 차례로 찾는데, 「봄ㅂ」에서 자리를 잃는다.
   */
  near: number | null;
  marks: DecorationSet;
}

type Action =
  | { kind: "search"; query: string }
  | { kind: "step"; by: 1 | -1 }
  /** 커서를 찾은 자리로 옮긴다. 작가가 옮긴 것이 아니다. */
  | { kind: "show" }
  | { kind: "clear" };

const NOTHING: Found = {
  query: "",
  matches: [],
  current: -1,
  near: null,
  marks: DecorationSet.empty,
};

/** 원고에 표시하는 수. 2만 개를 넘게 표시하면 브라우저가 그리느라 입력이 밀린다. 센 수는 줄이지 않는다. */
export const MAX_MARKS = 2000;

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
        switch (action?.kind) {
          case "search":
            return search(tr.doc, before, {
              query: action.query,
              near: before.near ?? tr.selection.from,
            });
          case "step":
            return step(tr.doc, before, action.by);
          case "show":
            return before;
          case "clear":
            return NOTHING;
          default:
            return follow(tr, before);
        }
      },
    },
    props: { decorations: (state) => found.getState(state)?.marks },
  });

/** 작가가 글을 고치거나 커서를 옮겼다. */
function follow(tr: Transaction, before: Found): Found {
  if (before.near === null || !(tr.docChanged || tr.selectionSet)) {
    return before;
  }
  const near = tr.selectionSet ? tr.selection.from : tr.mapping.map(before.near);
  if (!tr.docChanged) {
    return { ...before, near };
  }
  const seen = before.matches[before.current];
  const moved = { ...before, marks: before.marks.map(tr.mapping, tr.doc) };
  const from = seen === undefined ? near : tr.mapping.map(seen.from);
  return { ...search(tr.doc, moved, { query: before.query, near: from }), near };
}

/** `near` 와 그 뒤에서 처음 찾은 자리를 본다. 뒤에 없으면 맨 앞이다. */
function search(doc: Node, before: Found, { query, near }: { query: string; near: number }): Found {
  const matches = matchesOf(doc, query);
  const next = matches.findIndex(({ from }) => from >= near);
  const current = next === -1 && matches.length > 0 ? 0 : next;
  return { query, matches, current, near, marks: remark(doc, before.marks, { matches, current }) };
}

function step(doc: Node, before: Found, by: 1 | -1): Found {
  const { matches } = before;
  const current = (before.current + by + matches.length) % matches.length;
  const match = matches[current];
  return match === undefined
    ? before
    : {
        ...before,
        current,
        near: match.from,
        marks: remark(doc, before.marks, { matches, current }),
      };
}

/** 지금 자리에 가까운 것을 표시하고, 달라진 표시만 바꾼다. 모두 새로 만들면 긴 챕터에서 글자를 칠 때마다 입력이 늦는다. */
function remark(
  doc: Node,
  marks: DecorationSet,
  { matches, current }: Pick<Found, "matches" | "current">,
): DecorationSet {
  const first = Math.max(0, Math.min(current - MAX_MARKS / 2, matches.length - MAX_MARKS));
  const missing = new Map(
    matches
      .slice(first, first + MAX_MARKS)
      .map(({ from, to }, index) => [from, { from, to, isCurrent: first + index === current }]),
  );
  const stale = marks.find().filter(({ from, to, spec }) => {
    const wanted = missing.get(from);
    const isRight = wanted?.to === to && wanted.isCurrent === spec.isCurrent;
    if (isRight) {
      missing.delete(from);
    }
    return !isRight;
  });
  const added = [...missing.values()].map(({ from, to, isCurrent }) =>
    Decoration.inline(from, to, { class: isCurrent ? FOUND_CURRENT : FOUND }, { isCurrent }),
  );
  return marks.remove(stale).add(doc, added);
}

/** ProseMirror 는 바뀌지 않은 노드를 그대로 쓴다. 고친 문단만 다시 맞춘다. */
const foldedBlocks = new WeakMap<Node, FoldedText>();

function matchesOf(doc: Node, query: string): Range[] {
  const matches: Range[] = [];
  if (query === "") {
    return matches;
  }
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

/** 지금 찾은 것. 바뀌지 않았으면 같은 객체다. */
export const foundOf = (editor: Editor): Found => found.getState(editor.state) ?? NOTHING;

/** 찾은 말을 표시한다. 보이는 자리는 옮기지 않는다. */
export function searchFor(editor: Editor, query: string): void {
  const isBlank = query.trim() === "";
  dispatch(editor, { kind: "search", query: isBlank ? "" : foldText(query).text });
}

/** 표시를 지우고, 다음에는 커서부터 찾게 한다. */
export function clearSearch(editor: Editor): void {
  if (!editor.isDestroyed) {
    dispatch(editor, { kind: "clear" });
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
  const show: Action = { kind: "show" };
  const cursor = TextSelection.create(state.doc, match.to);
  view.dispatch(state.tr.setSelection(cursor).setMeta(found, show));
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
