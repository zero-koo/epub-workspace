import type { Block, ChapterDoc, FootnoteBlock } from "./document.js";
import {
  countsFromOne,
  isNumbered,
  mapReferences,
  numbersOf,
  partsOf,
  type Reference,
  referencesIn,
  renumber,
} from "./footnoteReferences.js";

/** 챕터 하나가 통째로 빈 문단 하나다. 새 챕터가 이렇다. */
const isUnwritten = ([only, ...rest]: readonly Block[]): boolean =>
  only?.type === "paragraph" && (only.content ?? []).length === 0 && rest.length === 0;

/**
 * `second` 의 글을 `first` 뒤에 잇는다. `at` 은 이어진 글이 시작하는 블록의 번호이고, 이을 글이 없으면 마지막 블록이다. 상한은 보지 않으므로 저장하기 전에
 * `validateShape` 를 지나야 한다.
 *
 * 각주의 `id` 가 겹치면 뒤의 것을 바꾸고, 번호가 겹치면 뒤의 번호를 앞의 마지막 번호에 이어 붙인다. 두 챕터의 번호가
 * 모두 1 부터 차례로 매긴 것이면 이은 글에도 차례로 매긴다. 나눌 때 양쪽에 둔 같은 각주는 다시 하나가 된다.
 */
export function joinChapters(
  first: ChapterDoc,
  second: ChapterDoc,
): { doc: ChapterDoc; at: number } {
  const [head, tail] = [partsOf(first), partsOf(second)];
  const headNotes = new Map(head.notes.map((note) => [note.attrs.id, note]));
  const shared = new Set(
    tail.notes.filter((note) => isSame(note, headNotes.get(note.attrs.id))).map(idOf),
  );
  const ids = newIds(head.notes, tail.notes);
  const headNumbers = numbersOf(referencesIn(first.content));
  const shift = shiftOf(
    [...headNumbers.values()],
    [...numbersOf(referencesIn(second.content))].flatMap(([id, number]) =>
      shared.has(id) && headNumbers.has(id) ? [] : number,
    ),
  );
  const change = (reference: Reference): Reference => {
    const { id, text } = reference;
    const number = (shared.has(id) ? headNumbers.get(id) : undefined) ?? Number(text) + shift;
    return {
      id: shared.has(id) ? id : (ids.get(id) ?? id),
      text: isNumbered(reference) ? String(number) : text,
    };
  };
  const notes = mapReferences(
    tail.notes.filter((note) => !shared.has(idOf(note))),
    change,
  ).map((note) => ({ ...note, attrs: { id: ids.get(idOf(note)) ?? idOf(note) } }));

  const headBlocks = isUnwritten(head.blocks) ? [] : head.blocks;
  const tailBlocks =
    isUnwritten(tail.blocks) && headBlocks.length > 0 ? [] : mapReferences(tail.blocks, change);
  const joined = [...headBlocks, ...tailBlocks, ...head.notes, ...notes];
  const content = countsFromOne(first) && countsFromOne(second) ? renumber(joined) : joined;
  return {
    doc: { type: "doc", content } as unknown as ChapterDoc,
    at: tailBlocks.length > 0 ? headBlocks.length : headBlocks.length - 1,
  };
}

const idOf = ({ attrs }: FootnoteBlock): string => attrs.id;

/** 안에 참조가 있는 각주는 가리키는 것까지 같아야 하므로 같다고 보지 않는다. */
const isSame = (note: FootnoteBlock, other: FootnoteBlock | undefined): boolean =>
  JSON.stringify(note) === JSON.stringify(other) && referencesIn([note]).length === 0;

/** 앞 챕터에 이미 있는 `id` 마다 아무도 쓰지 않는 것. */
function newIds(
  head: readonly FootnoteBlock[],
  tail: readonly FootnoteBlock[],
): ReadonlyMap<string, string> {
  const taken = new Set([...head, ...tail].map(idOf));
  const inHead = new Set(head.map(idOf));
  const ids = new Map<string, string>();
  let count = 0;
  for (const id of tail.map(idOf).filter((one) => inHead.has(one))) {
    do {
      count += 1;
    } while (taken.has(`n${count}`));
    ids.set(id, `n${count}`);
  }
  return ids;
}

/** 뒤의 번호에 더할 수. 이미 앞의 번호보다 뒤에서 시작하면 0 이다. */
function shiftOf(head: readonly number[], tail: readonly number[]): number {
  const last = head.reduce((most, number) => Math.max(most, number), 0);
  const first = tail.reduce((least, number) => Math.min(least, number), Number.POSITIVE_INFINITY);
  return first <= last ? last - first + 1 : 0;
}
