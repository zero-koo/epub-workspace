/** 루비와 링크를 넣고 고치고 빼는 일(docs/SCREENS.md §9.3). */

import type { Editor } from "@tiptap/core";
import type { MarkType, Node } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { type MarkRun, markRuns, markRunsAt, type Range, textIn } from "./markRuns.js";
import { markType } from "./schema.js";

/** 마크를 씌울 자리. 걸친 마크가 있으면 그 끝까지 넓힌다. 그러지 않으면 읽기 하나가 둘로 갈라진다. */
export interface MarkTarget extends Range {
  /** 이미 마크가 있다. */
  isOn: boolean;
  /** 칸에 처음부터 적어 둘 값. 고른 것이 마크 하나일 때만 있다. */
  value: string;
}

function targetOf(state: EditorState, type: MarkType, attribute: string): MarkTarget | null {
  const { doc, selection } = state;
  const runs = markRunsAt(doc, type, selection);
  const text = textIn(doc, selection);
  const [first] = runs;
  if (first === undefined) {
    return text && { ...text, isOn: false, value: "" };
  }
  const from = Math.min(first.from, text?.from ?? first.from);
  const to = Math.max(runs.at(-1)?.to ?? first.to, text?.to ?? first.to);
  const isOneRun = from === first.from && to === first.to;
  return { from, to, isOn: true, value: isOneRun ? String(first.mark.attrs[attribute]) : "" };
}

/** 루비를 씌울 자리. 문단이나 줄바꿈을 넘으면 읽기가 두 번 나오므로 `null` 이다(docs/ARCHITECTURE.md §5.4). */
export function rubyTarget(state: EditorState): MarkTarget | null {
  const target = targetOf(state, markType(state.schema, "ruby"), "reading");
  return target !== null && isUnbroken(state.doc, target) ? target : null;
}

function isUnbroken(doc: Node, { from, to }: Range): boolean {
  if (!doc.resolve(from).sameParent(doc.resolve(to))) {
    return false;
  }
  let isTextOnly = true;
  doc.nodesBetween(from, to, (node) => {
    if (node.isInline && !node.isText) {
      isTextOnly = false;
    }
  });
  return isTextOnly;
}

export const linkTarget = (state: EditorState): MarkTarget | null =>
  targetOf(state, markType(state.schema, "link"), "href");

/** 읽기를 씌운다. 빈 읽기면 뺀다. */
export function setRuby(editor: Editor, reading: string): void {
  const { state } = editor;
  const target = rubyTarget(state);
  if (target === null) {
    return;
  }
  const type = markType(state.schema, "ruby");
  const tr = state.tr.removeMark(target.from, target.to, type);
  const read = reading.trim();
  if (read !== "") {
    const whole = joinSame(markRuns(tr.doc, type), target, read);
    tr.addMark(whole.from, whole.to, type.create({ reading: whole.reading }));
  }
  editor.view.dispatch(tr);
}

/** 읽기가 같은 루비가 맞붙으면 하나로 이어진다. 가져올 때처럼 읽기도 함께 잇는다(`各各`, `각각`). */
function joinSame(runs: readonly MarkRun[], { from, to }: Range, reading: string) {
  const isSame = (run: MarkRun) => run.mark.attrs.reading === reading;
  const before = runs.find((run) => run.to === from && isSame(run));
  const after = runs.find((run) => run.from === to && isSame(run));
  return {
    from: before?.from ?? from,
    to: after?.to ?? to,
    reading: reading.repeat(1 + Number(before !== undefined) + Number(after !== undefined)),
  };
}

/** 주소를 단다. `null` 이면 뺀다. */
export function setLink(editor: Editor, href: string | null): void {
  const { state } = editor;
  const target = linkTarget(state);
  if (target === null) {
    return;
  }
  const type = markType(state.schema, "link");
  const footnote = markType(state.schema, "footnote");
  const { from, to } = target;
  const tr = state.tr.removeMark(from, to, type);
  if (href !== null) {
    const mark = type.create({ href });
    state.doc.nodesBetween(from, to, (node, position) => {
      // 링크는 각주 표시를 밀어내고, 그러면 각주의 글까지 없어진다.
      if (node.isText && !footnote.isInSet(node.marks)) {
        tr.addMark(Math.max(from, position), Math.min(to, position + node.nodeSize), mark);
      }
    });
  }
  editor.view.dispatch(tr);
}

const WEB = /^https?:\/\//iu;
const MAILTO = /^mailto:[^\s@]+@[^\s@]+$/iu;
const MAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/u;
/** `example.com:8080` 의 `:` 뒤는 숫자다. */
const OTHER_SCHEME = /^[a-z][a-z\d+.-]*:(?!\d)/iu;
const LEADING_SLASHES = /^\/\//u;

/** 적은 주소를 링크로 쓸 주소로 바꾼다. 웹 주소나 메일 주소가 아니면 `null` 이다. */
export function hrefFrom(input: string): string | null {
  const text = input.trim();
  if (MAILTO.test(text)) {
    return text;
  }
  if (MAIL.test(text)) {
    return `mailto:${text}`;
  }
  if (WEB.test(text)) {
    return hasHost(text) ? text : null;
  }
  if (OTHER_SCHEME.test(text)) {
    return null;
  }
  const address = `https://${text.replace(LEADING_SLASHES, "")}`;
  // 점이 없으면 주소가 아니라 낱말이다.
  return hasHost(address) && new URL(address).hostname.includes(".") ? address : null;
}

/** `https://.com` 도 `URL` 은 받아들이지만 내보낼 때 링크가 빠진다. */
function hasHost(address: string): boolean {
  return (
    URL.canParse(address) && new URL(address).hostname.split(".").every((label) => label !== "")
  );
}
