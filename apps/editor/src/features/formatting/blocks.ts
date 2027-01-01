/** 문단 종류와 넣기 메뉴(docs/SCREENS.md §9.2, §9.3). */

import type { Editor } from "@tiptap/core";
import { NodeRange, type ResolvedPos } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { findWrapping, liftTarget } from "@tiptap/pm/transform";
import { withoutBlocks } from "./footnotePairs.js";
import { nodeType } from "./schema.js";

export const KINDS = [
  { value: "body", label: "본문" },
  { value: "heading1", label: "제목 1" },
  { value: "heading2", label: "제목 2" },
  { value: "heading3", label: "제목 3" },
  { value: "quote", label: "인용" },
] as const;

export type Kind = (typeof KINDS)[number]["value"];

const LEVELS = { heading1: 1, heading2: 2, heading3: 3 } as const;

/** `position` 을 감싼 가장 안쪽의 `name` 이 있는 깊이. 없으면 0 이다. */
function depthOf($position: ResolvedPos, name: string): number {
  let { depth } = $position;
  while (depth > 0 && $position.node(depth).type.name !== name) {
    depth -= 1;
  }
  return depth;
}

/** 고른 문단과 제목의 자리. 이미지의 캡션은 문단이 아니다. */
export function paragraphsIn({ doc, selection }: EditorState): number[] {
  const positions: number[] = [];
  const { from, to } = withoutBlocks(doc, selection);
  doc.nodesBetween(from, to, (node, position) => {
    if (node.type.name === "paragraph" || node.type.name === "heading") {
      positions.push(position);
    }
  });
  return positions;
}

/** 고른 문단의 종류. 섞여 있으면 `mixed` 다. */
export function kindOf(state: EditorState): Kind | "mixed" {
  const kinds = new Set(
    paragraphsIn(state).map((position): Kind => {
      const $inside = state.doc.resolve(position + 1);
      if (depthOf($inside, "blockquote") > 0) {
        return "quote";
      }
      const { type, attrs } = $inside.parent;
      return type.name === "heading" ? (`heading${attrs.level}` as Kind) : "body";
    }),
  );
  const [kind] = kinds;
  return kinds.size > 1 ? "mixed" : (kind ?? "body");
}

/** 고른 문단의 종류를 바꾼다. 제목은 목록 안에 둘 수 없어 목록에서 꺼낸다. */
export function setKind(editor: Editor, kind: Kind): void {
  const { state } = editor;
  const { schema, tr } = state;
  const positions = paragraphsIn(state);
  if (kind === kindOf(state) || positions.length === 0) {
    return;
  }
  const isHeading = kind !== "body" && kind !== "quote";
  for (const position of positions) {
    liftOutOf(tr, position, "blockquote");
    if (isHeading) {
      liftOutOf(tr, position, "list_item");
    }
  }
  const type = nodeType(schema, isHeading ? "heading" : "paragraph");
  const attributes = isHeading ? { level: LEVELS[kind] } : {};
  for (const position of positions) {
    const at = tr.mapping.map(position);
    tr.setBlockType(at + 1, at + 1, type, ({ attrs: { align } }) => ({ ...attributes, align }));
  }
  if (kind === "quote" && !wrapInQuote(tr)) {
    return;
  }
  editor.view.dispatch(tr.scrollIntoView());
}

/** 문단 하나를 감싼 `name` 이 없어질 때까지 꺼낸다. */
function liftOutOf(tr: Transaction, position: number, name: "blockquote" | "list_item"): void {
  while (true) {
    const $inside = tr.doc.resolve(tr.mapping.map(position) + 1);
    const depth = depthOf($inside, name);
    if (depth === 0) {
      return;
    }
    const range =
      name === "list_item" ? splitItem(tr, $inside, depth) : new NodeRange($inside, $inside, depth);
    const target = liftTarget(range);
    if (target === null) {
      return;
    }
    tr.lift(range, target);
  }
}

/** 항목의 첫 문단만 꺼내면 남은 것이 문단으로 시작하지 않을 수 있다. 항목에 든 것을 모두 함께 꺼낸다. */
function splitItem(tr: Transaction, $inside: ResolvedPos, depth: number): NodeRange {
  return new NodeRange(
    tr.doc.resolve($inside.start(depth)),
    tr.doc.resolve($inside.end(depth)),
    depth,
  );
}

/** 고른 것을 통째로 감쌀 수 있는 가장 안쪽에서 감싼다. 목록 안이면 목록째 감싼다. 감쌀 수 없으면 `false` 다. */
function wrapInQuote(tr: Transaction): boolean {
  const { from, to } = withoutBlocks(tr.doc, tr.selection);
  const [$from, $to] = [tr.doc.resolve(from), tr.doc.resolve(to)];
  const inner = $from.blockRange($to);
  const quote = nodeType(tr.doc.type.schema, "blockquote");
  for (let depth = inner?.depth ?? -1; depth >= 0; depth -= 1) {
    const range = new NodeRange($from, $to, depth);
    const wrapping = findWrapping(range, quote);
    if (wrapping !== null) {
      tr.wrap(range, wrapping);
      return true;
    }
  }
  return false;
}

/** 「+」가 붙는 자리. 커서가 빈 문단에 있을 때다. 목록의 빈 항목은 목록을 끝내려는 것이라 뺀다. */
export function emptyParagraph({ selection }: EditorState): number | null {
  const { $from, empty } = selection;
  const isEmpty =
    empty &&
    $from.depth > 0 &&
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0 &&
    $from.node(-1).type.name !== "list_item";
  return isEmpty ? $from.before() : null;
}

/** 커서가 있는 문단 앞에 장면 전환을 넣는다. 문단은 남아 이어 쓸 수 있다. 넣을 수 없는 자리면 `false` 다. */
export function insertSceneBreak(tr: Transaction): boolean {
  const { $from } = tr.selection;
  const rule = nodeType(tr.doc.type.schema, "horizontal_rule");
  const index = $from.index(-1);
  if (!$from.node(-1).canReplaceWith(index, index, rule)) {
    return false;
  }
  tr.insert($from.before(), rule.create()).scrollIntoView();
  return true;
}

/** 넣기 메뉴에서 이미지를 뺀 것. `mark` 는 줄 처음에 치면 같은 것이 되는 표시다. */
export const INSERTS: readonly { label: string; mark: string; insert: (editor: Editor) => void }[] =
  [
    {
      label: "장면 전환",
      mark: "***",
      insert: (editor) => {
        const { tr } = editor.state;
        if (insertSceneBreak(tr)) {
          editor.view.dispatch(tr);
        }
      },
    },
    { label: "제목 1", mark: "#", insert: ({ commands }) => commands.setHeading({ level: 1 }) },
    { label: "제목 2", mark: "##", insert: ({ commands }) => commands.setHeading({ level: 2 }) },
    { label: "제목 3", mark: "###", insert: ({ commands }) => commands.setHeading({ level: 3 }) },
    { label: "인용", mark: ">", insert: ({ commands }) => commands.setBlockquote() },
    { label: "번호 목록", mark: "1.", insert: ({ commands }) => commands.toggleOrderedList() },
    { label: "글머리 목록", mark: "-", insert: ({ commands }) => commands.toggleBulletList() },
  ];
