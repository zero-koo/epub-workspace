/** 정규형과 대소문자를 가리지 않고 견주기(docs/SCREENS.md §9.8). */

/** 원래 글에서의 자리. UTF-16 단위다. */
export interface Range {
  from: number;
  to: number;
}

/** NFC 와 소문자로 맞춘 글. */
export interface FoldedText {
  text: string;
  /**
   * `text` 의 글자마다 그것이 나온 원래 글의 자리. 시작과 끝이 번갈아 있다. 두 글의 자리가 같으면 `null` 이다. 풀어 쓴
   * 책을 통째로 들고 있어도 되게 객체 대신 수로 둔다.
   */
  sources: Uint32Array | null;
}

/** 앞 글자와 합쳐질 수 있는 글자(결합 문자, 한글의 가운뎃소리와 끝소리)를 앞 글자와 묶는다. */
const CLUSTER = /[^\p{M}\u1160-\u11ff\ud7b0-\ud7ff]?[\p{M}\u1160-\u11ff\ud7b0-\ud7ff]*/gsu;

/** `Σ` 의 소문자는 낱말의 끝에서만 `ς` 라, 묶음마다 바꾼 것과 통째로 바꾼 것이 달라진다. 하나로 맞춘다. */
const foldCase = (text: string): string => text.toLowerCase().replaceAll("ς", "σ");

export function foldText(original: string): FoldedText {
  const composed = original.normalize("NFC");
  const text = foldCase(composed);
  if (composed === original && text.length === original.length) {
    return { text, sources: null };
  }
  let folded = "";
  const sources: number[] = [];
  for (const { 0: cluster, index } of original.matchAll(CLUSTER)) {
    const part = foldCase(cluster.normalize("NFC"));
    folded += part;
    const source = [index, index + cluster.length];
    sources.push(...Array.from({ length: part.length }, () => source).flat());
  }
  return { text: folded, sources: Uint32Array.from(sources) };
}

/** `query` 가 나오는 원래 글의 자리. 서로 겹치지 않는다. `query` 는 `foldText` 로 맞춘 비지 않은 글이다. */
export function rangesOf({ text, sources }: FoldedText, query: string): Range[] {
  const ranges: Range[] = [];
  let at = text.indexOf(query);
  while (at !== -1) {
    const end = at + query.length;
    const from = sources === null ? at : sources[2 * at];
    const to = sources === null ? end : sources[2 * end - 1];
    if (from !== undefined && to !== undefined) {
      ranges.push({ from, to });
    }
    at = text.indexOf(query, end);
  }
  return ranges;
}
