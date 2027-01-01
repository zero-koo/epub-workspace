/** 찾은 말을 바꾸는 법(docs/SCREENS.md §9.8). 서식, 루비, 각주를 지키는 규칙이 여기 있다. */

import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Mark, type Node } from "@tiptap/pm/model";
import type { Transform } from "@tiptap/pm/transform";
import { markRuns } from "../formatting/markRuns.js";
import { markType } from "../formatting/schema.js";
import type { Range } from "./foldedText.js";
import type { Place } from "./places.js";

/** 문서에서 바뀌는 자리와 그 자리에 들어갈 글. */
interface Change extends Range {
  insert: string;
}

/** 찾은 말과 바꿀 말의 같은 앞뒤를 남기고 다른 가운데만 바꾼다. 남긴 글자는 서식도 그대로다. */
function changeAt({ from, to, start, block }: Place, replacement: string): Change {
  const found = block.text.slice(from - start, to - start);
  const shorter = Math.min(found.length, replacement.length);
  let head = 0;
  while (head < shorter && found[head] === replacement[head]) {
    head += 1;
  }
  if (splitsPair(found, head) || splitsPair(replacement, head)) {
    head -= 1;
  }
  let tail = 0;
  while (tail < shorter - head && found.at(-1 - tail) === replacement.at(-1 - tail)) {
    tail += 1;
  }
  if (
    splitsPair(found, found.length - tail) ||
    splitsPair(replacement, replacement.length - tail)
  ) {
    tail -= 1;
  }
  return {
    from: from + head,
    to: to - tail,
    insert: replacement.slice(head, replacement.length - tail),
  };
}

const LOW_SURROGATE = /^[\udc00-\udfff]/u;
/** `at` 에서 나누면 두 자리로 된 글자가 갈라진다. */
const splitsPair = (text: string, at: number): boolean =>
  at > 0 && at < text.length && LOW_SURROGATE.test(text.slice(at));

/** 마크 하나가 바뀌는 글에 걸친다. 글을 넣기만 하면 그 가운데에 넣을 때만이다. */
const touches = (mark: Range, { from, to }: Range): boolean => mark.from < to && mark.to > from;

export type Effect =
  | { kind: "change"; dropsRuby: boolean }
  /** 각주의 참조 표시가 바뀌는 글에 끼어 있다. 바꾸면 각주의 글까지 없어진다. */
  | { kind: "footnote" }
  /** 바꿔도 글이 그대로다. */
  | { kind: "same" };

/** 이 자리를 바꾸면 어떻게 되는지. */
export function effectOf(place: Place, replacement: string): Effect {
  const { from, to, insert } = changeAt(place, replacement);
  if (from === to && insert === "") {
    return { kind: "same" };
  }
  const inBlock = { from: from - place.start, to: to - place.start };
  return place.block.footnotes.some((mark) => touches(mark, inBlock))
    ? { kind: "footnote" }
    : { kind: "change", dropsRuby: place.block.rubies.some((mark) => touches(mark, inBlock)) };
}

/**
 * `places` 를 모두 바꾼다. 바꿀 수 없는 자리는 그대로 둔다. `places` 는 `tr` 의 지금 문서에서 찾은 것이다.
 *
 * 블록마다 한 번에 바꾼다. 자리마다 바꾸면 2만 곳을 바꾸는 데 수십 초가 걸린다.
 */
export function replacePlaces(tr: Transform, places: readonly Place[], replacement: string): void {
  const byBlock = Map.groupBy(places, ({ start }) => start);
  // 뒤에서부터 바꾸면 앞의 자리가 밀리지 않는다.
  for (const [start, inBlock] of [...byBlock].toReversed()) {
    const block = tr.doc.resolve(start).parent;
    const changes = inBlock
      .filter((place) => effectOf(place, replacement).kind === "change")
      .map((place) => {
        const { from, to, insert } = changeAt(place, replacement);
        const neighbor = Math.max(from - 1, place.from) - start;
        return { from: from - start, to: to - start, insert, neighbor };
      });
    if (changes.length > 0) {
      const { from, to, content } = rewritten(block, changes);
      tr.replaceWith(start + from, start + to, content);
    }
  }
}

interface BlockChange extends Change {
  /** 글을 넣기만 할 때 서식을 따를 글자의 자리. */
  neighbor: number;
}

/** 블록에서 바뀌는 부분과 그 자리에 들어갈 것. `changes` 는 앞에서부터고 겹치지 않는다. */
function rewritten(block: Node, changes: readonly BlockChange[]): Range & { content: Fragment } {
  const { schema } = block.type;
  const ruby = markType(schema, "ruby");
  const stale = markRuns(block, ruby).filter((run) =>
    changes.some((change) => touches(run, change)),
  );
  const from = Math.min(changes[0]?.from ?? 0, stale[0]?.from ?? block.content.size);
  const to = Math.max(changes.at(-1)?.to ?? 0, stale.at(-1)?.to ?? 0);
  /** 바뀌지 않는 글. 읽기가 맞지 않게 된 루비는 뺀다. */
  const kept = (start: number, end: number): Node[] => {
    const nodes: Node[] = [];
    block.content.cut(start, end).forEach((node, offset) => {
      const at = start + offset;
      const isStale = stale.some((run) => run.from <= at && at < run.to);
      nodes.push(isStale ? node.mark(ruby.removeFromSet(node.marks)) : node);
    });
    return nodes;
  };
  const nodes: Node[] = [];
  let at = from;
  for (const change of changes) {
    nodes.push(...kept(at, change.from));
    if (change.insert !== "") {
      nodes.push(schema.text(change.insert, marksFor(block, change)));
    }
    at = change.to;
  }
  return { from, to, content: Fragment.fromArray([...nodes, ...kept(at, to)]) };
}

/** 새 글은 바뀌는 첫 글자의 서식을 받는다. 넣기만 하면 찾은 말 안의 이웃 글자를 따른다. */
function marksFor(block: Node, { from, to, neighbor }: BlockChange): readonly Mark[] {
  const range = from < to ? { from, to } : { from: neighbor, to: neighbor + 1 };
  let marks: readonly Mark[] | undefined;
  let link: Mark | undefined;
  block.nodesBetween(range.from, range.to, (node) => {
    marks ??= node.marks;
    link ??= node.marks.find(({ type }) => type.name === "link");
  });
  const formats = (marks ?? []).filter(({ type }) => !ATTACHED.has(type.name));
  // 링크의 주소는 글자에 보이지 않아, 첫 글자에 없다고 빼면 작가가 잃은 것을 모른다.
  return link === undefined ? formats : link.addToSet(formats);
}

/** 글의 모양이 아니라 그 글자에 딸린 것. 새 글자가 물려받지 않는다. */
const ATTACHED: ReadonlySet<string> = new Set(["ruby", "footnote", "link"]);

/** 열린 원고에서 바꾼다. 되돌리기 한 번으로 모두 돌아온다. */
export function replaceInEditor(
  { view }: Editor,
  places: readonly Place[],
  replacement: string,
): void {
  const tr = closeHistory(view.state.tr);
  replacePlaces(tr, places, replacement);
  view.dispatch(tr);
  // 바로 이어 친 글이 같은 되돌리기에 묶이지 않게 한다.
  view.dispatch(closeHistory(view.state.tr));
}
