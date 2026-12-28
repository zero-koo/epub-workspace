import type { Mark, MarkType, Node } from "@tiptap/pm/model";

/** 같은 마크가 이어진 글. 안에서 일부만 굵어 텍스트 노드가 나뉘어 있어도 하나다. */
export interface MarkRun {
  from: number;
  to: number;
  mark: Mark;
  text: string;
}

export interface Range {
  from: number;
  to: number;
}

/** 문서에서 `type` 이 이어진 자리를 앞에서부터 준다. */
export function markRuns(
  doc: Node,
  type: MarkType,
  { from, to }: Range = { from: 0, to: doc.content.size },
): MarkRun[] {
  const runs: MarkRun[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    const mark = node.isText ? type.isInSet(node.marks) : undefined;
    if (mark === undefined) {
      return;
    }
    const text = node.text ?? "";
    const last = runs.at(-1);
    if (last?.to === position && last.mark.eq(mark)) {
      last.to += node.nodeSize;
      last.text += text;
    } else {
      runs.push({ from: position, to: position + node.nodeSize, mark, text });
    }
  });
  return runs;
}

/** `range` 에 걸친 것. 커서 하나면 앞뒤에 닿은 것도 든다. 잘리지 않고 통째로 준다. */
export function markRunsAt(doc: Node, type: MarkType, { from, to }: Range): MarkRun[] {
  const around = { from: doc.resolve(from).start(), to: doc.resolve(to).end() };
  const isCursor = from === to;
  return markRuns(doc, type, around).filter((run) =>
    isCursor ? run.from <= from && run.to >= to : run.from < to && run.to > from,
  );
}

/** 고른 범위에서 글이 있는 데까지. 다음 문단의 처음에 걸친 끝 같은 것을 뺀다. 글이 없으면 `null` 이다. */
export function textIn(doc: Node, { from, to }: Range): Range | null {
  let found: Range | null = null;
  if (from === to) {
    return null;
  }
  doc.nodesBetween(from, to, (node, position) => {
    if (node.isText) {
      const end = Math.min(to, position + node.nodeSize);
      found = { from: found?.from ?? Math.max(from, position), to: end };
    }
  });
  return found;
}
