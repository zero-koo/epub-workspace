/** 짝이 된 문단의 글을 낱말로 견준다. */

import type { Inline, Mark } from "@epub/chapter";
import { diffArrays } from "diff";
import { itemAt } from "./itemAt.js";
import { footnoteOf } from "./leaves.js";

export type ChangeKind = "removed" | "added" | "restyled";

/** 이어진 글 한 조각. */
export interface Run {
  /** 그대로면 `null` 이다. */
  change: ChangeKind | null;
  /** 문단이 갈리거나 합쳐진 자리는 `paragraph_break` 다. */
  inline: Inline | { type: "paragraph_break" };
  /** 서식만 바뀌었으면 무엇이 바뀌었는지. */
  note: string;
}

/** 이보다 많이 다르면 문단을 통째로 바꾼 것으로 본다. */
const MAX_EDITS = 4000;
const WORDS = new Intl.Segmenter("ko", { granularity: "word" });
const LETTERS = /[\p{L}\p{N}]/gu;
/** 띄어쓰기, 줄바꿈, 문단이 갈린 자리. */
const SPACE = /^(?:\s+|\0.*)$/u;
const PARAGRAPH = "\0paragraph";

const MARK_LABELS: Record<Mark["type"], string> = {
  bold: "굵게",
  italic: "기울임",
  underline: "밑줄",
  strikethrough: "취소선",
  ruby: "루비",
  link: "링크",
  footnote: "각주",
};

type TextInline = Extract<Inline, { type: "text" }>;

interface Token {
  key: string;
  pieces: readonly Run["inline"][];
  /** 글자와 숫자의 수. 띄어쓰기와 부호는 0 이다. */
  size: number;
}

/** 다른 곳 하나. 두 글에서 차지한 토큰의 자리다. */
interface Hunk {
  before: [start: number, end: number];
  after: [start: number, end: number];
}

/** 두 글을 차례로 이은 조각들. 한쪽이 여러 문단이면 갈린 자리도 견준다. */
export function compareWords(
  before: readonly (readonly Inline[])[],
  after: readonly (readonly Inline[])[],
): Run[] {
  const [old, now] = [tokensOf(before), tokensOf(after)];
  const runs: Run[] = [];
  const keep = (tokens: readonly Token[], from: number) => {
    for (const [at, token] of tokens.entries()) {
      runs.push(...restyled(token, itemAt(now, from + at)));
    }
  };
  const put = (change: ChangeKind, tokens: readonly Token[]) =>
    runs.push(
      ...tokens.flatMap(({ pieces }) => pieces.map((inline) => ({ change, inline, note: "" }))),
    );
  let [left, right] = [0, 0];
  for (const { before: lost, after: gained } of hunksOf(old, now)) {
    keep(old.slice(left, lost[0]), right);
    put("removed", old.slice(...lost));
    put("added", now.slice(...gained));
    [left, right] = [lost[1], gained[1]];
  }
  keep(old.slice(left), right);
  return joinRuns(runs);
}

function tokensOf(paragraphs: readonly (readonly Inline[])[]): Token[] {
  const tokens: Token[] = [];
  let words: TextInline[] = [];
  const cut = () => {
    tokens.push(...wordsIn(words));
    words = [];
  };
  for (const [at, inlines] of paragraphs.entries()) {
    if (at > 0) {
      cut();
      tokens.push({ key: PARAGRAPH, pieces: [{ type: "paragraph_break" }], size: 0 });
    }
    for (const inline of inlines) {
      const footnote = footnoteOf(inline);
      if (inline.type === "hard_break") {
        cut();
        tokens.push({ key: "\0break", pieces: [inline], size: 0 });
      } else if (footnote === undefined) {
        words.push(inline);
      } else {
        cut();
        tokens.push({ key: `\0${footnote}`, pieces: [inline], size: inline.text.length });
      }
    }
  }
  cut();
  return tokens;
}

/** 서식이 낱말 가운데서 바뀌어도 낱말은 하나다. */
function wordsIn(texts: readonly TextInline[]): Token[] {
  const tokens: Token[] = [];
  let [at, used] = [0, 0];
  for (const { segment } of WORDS.segment(texts.map(({ text }) => text).join(""))) {
    const pieces: Inline[] = [];
    let left = segment.length;
    while (left > 0) {
      const source = itemAt(texts, at);
      const text = source.text.slice(used, used + left);
      pieces.push({ ...source, text });
      left -= text.length;
      used += text.length;
      if (used === source.text.length) {
        at += 1;
        used = 0;
      }
    }
    tokens.push({ key: segment, pieces, size: segment.match(LETTERS)?.length ?? 0 });
  }
  return tokens;
}

function hunksOf(old: readonly Token[], now: readonly Token[]): Hunk[] {
  const changes = diffArrays(
    old.map(({ key }) => key),
    now.map(({ key }) => key),
    { maxEditLength: MAX_EDITS },
  );
  if (changes === undefined) {
    return [{ before: [0, old.length], after: [0, now.length] }];
  }
  const hunks: Hunk[] = [];
  let [left, right] = [0, 0];
  for (const { added, removed, count } of changes) {
    const before = left + (added ? 0 : count);
    const after = right + (removed ? 0 : count);
    if (added || removed) {
      const last = hunks.at(-1);
      if (last?.before[1] === left && last.after[1] === right) {
        last.before[1] = before;
        last.after[1] = after;
      } else {
        hunks.push({ before: [left, before], after: [right, after] });
      }
    }
    [left, right] = [before, after];
  }
  return joinHunks(hunks, old, now).map((hunk) => slide(trim(hunk, old, now), old, now));
}

const sizeOf = (tokens: readonly Token[]): number =>
  tokens.reduce((total, { size }) => total + size, 0);

/**
 * 바뀐 낱말 사이에 우연히 남은 짧은 글은 함께 바뀐 것으로 본다. 그대로 두면 「문패는」과 「문패의 글자는」이 한 글자씩
 * 번갈아 나와 읽을 수 없다.
 */
function joinHunks(hunks: readonly Hunk[], old: readonly Token[], now: readonly Token[]): Hunk[] {
  const weigh = ({ before, after }: Hunk): number =>
    Math.max(sizeOf(old.slice(...before)), sizeOf(now.slice(...after)));
  const joined: { hunk: Hunk; size: number }[] = [];
  for (const hunk of hunks) {
    let next = { hunk, size: weigh(hunk) };
    for (let last = joined.at(-1); last !== undefined; last = joined.at(-1)) {
      const between = old.slice(last.hunk.before[1], next.hunk.before[0]);
      const smaller = Math.min(last.size, next.size);
      if (
        smaller === 0 ||
        between.some(({ key }) => key === "\0break") ||
        2 * sizeOf(between) > smaller
      ) {
        break;
      }
      joined.pop();
      next = {
        hunk: {
          before: [last.hunk.before[0], next.hunk.before[1]],
          after: [last.hunk.after[0], next.hunk.after[1]],
        },
        size: last.size + next.size + sizeOf(between),
      };
    }
    joined.push(next);
  }
  return joined.map(({ hunk }) => hunk);
}

/** 양쪽의 처음과 끝에 함께 있는 것은 바뀌지 않았다. */
function trim({ before, after }: Hunk, old: readonly Token[], now: readonly Token[]): Hunk {
  let [[left, leftEnd], [right, rightEnd]] = [before, after];
  while (left < leftEnd && right < rightEnd && old[left]?.key === now[right]?.key) {
    left += 1;
    right += 1;
  }
  while (left < leftEnd && right < rightEnd && old[leftEnd - 1]?.key === now[rightEnd - 1]?.key) {
    leftEnd -= 1;
    rightEnd -= 1;
  }
  return { before: [left, leftEnd], after: [right, rightEnd] };
}

const isSpace = (token: Token | undefined): boolean =>
  token === undefined || (token.size === 0 && SPACE.test(token.key));

/** 넣기만 했거나 빼기만 한 글은 앞의 띄어쓰기 대신 뒤의 띄어쓰기를 갖게 옮긴다. */
function slide(hunk: Hunk, old: readonly Token[], now: readonly Token[]): Hunk {
  const isAdded = hunk.before[0] === hunk.before[1];
  if (!isAdded && hunk.after[0] !== hunk.after[1]) {
    return hunk;
  }
  const tokens = isAdded ? now : old;
  const [start, end] = isAdded ? hunk.after : hunk.before;
  const startsWord = (at: number) => isSpace(tokens[at - 1]) && !isSpace(tokens[at]);
  const moveBy = (distance: number): Hunk => ({
    before: [hunk.before[0] + distance, hunk.before[1] + distance],
    after: [hunk.after[0] + distance, hunk.after[1] + distance],
  });
  if (startsWord(start)) {
    return hunk;
  }
  const length = end - start;
  for (
    let by = 1;
    by <= length && tokens[start + by - 1]?.key === tokens[end + by - 1]?.key;
    by += 1
  ) {
    if (startsWord(start + by)) {
      return moveBy(by);
    }
  }
  for (let by = 1; by <= length && tokens[start - by]?.key === tokens[end - by]?.key; by += 1) {
    if (startsWord(start - by)) {
      return moveBy(-by);
    }
  }
  return hunk;
}

interface Span {
  inline: TextInline;
  start: number;
  end: number;
}

function spansOf({ pieces }: Token): Span[] {
  let end = 0;
  return pieces.flatMap((inline) => {
    if (inline.type !== "text") {
      return [];
    }
    const start = end;
    end += inline.text.length;
    return [{ inline, start, end }];
  });
}

/** 글이 같은 토큰. 서식이 다른 데서 나눈다. 다시 매긴 각주 번호는 그때와 길이가 다를 수 있다. */
function restyled(old: Token, now: Token): Run[] {
  const before = spansOf(old);
  const spans = spansOf(now);
  if (spans.length === 0) {
    return now.pieces.map((inline) => ({ change: null, inline, note: "" }));
  }
  return spans.flatMap(({ inline, start, end }) => {
    const cuts = before.map((span) => span.end).filter((cut) => cut > start && cut < end);
    return [start, ...cuts].map((from, at): Run => {
      const source = before.find((span) => from < span.end) ?? before.at(-1);
      const note = markNote(source?.inline.marks, inline.marks);
      return {
        change: note === "" ? null : "restyled",
        inline: { ...inline, text: inline.text.slice(from - start, (cuts[at] ?? end) - start) },
        note,
      };
    });
  });
}

/** 더하고 빼고 바꾼 서식. 같으면 비어 있다. */
function markNote(before: readonly Mark[] = [], after: readonly Mark[] = []): string {
  if (before.length === 0 && after.length === 0) {
    return "";
  }
  return (Object.keys(MARK_LABELS) as Mark["type"][])
    .flatMap((type) => {
      const [old, now] = [before, after].map((marks) => marks.find((mark) => mark.type === type));
      if (JSON.stringify(old) === JSON.stringify(now)) {
        return [];
      }
      if (old === undefined) {
        return [`${MARK_LABELS[type]} 넣음`];
      }
      return [`${MARK_LABELS[type]} ${now === undefined ? "뺌" : "바뀜"}`];
    })
    .join(" · ");
}

/** 이어진 같은 모양의 글을 한 조각으로 잇는다. */
function joinRuns(runs: readonly Run[]): Run[] {
  const joined: Run[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (
      last?.inline.type === "text" &&
      run.inline.type === "text" &&
      last.change === run.change &&
      last.note === run.note &&
      JSON.stringify(last.inline.marks) === JSON.stringify(run.inline.marks)
    ) {
      last.inline = { ...last.inline, text: last.inline.text + run.inline.text };
    } else {
      joined.push({ ...run });
    }
  }
  return joined;
}
