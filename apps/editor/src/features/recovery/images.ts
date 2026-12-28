/** 서버는 오류에 `src` 의 앞부분만 담는다(docs/ARCHITECTURE.md §9.3). */
const REPORTED_LENGTH = 64;

export interface WithoutImages {
  doc: string;
  /** 뺀 이미지의 `src`. */
  omitted: ReadonlySet<string>;
}

/** 본문에서 이미지를 빼고 캡션만 문단으로 남긴다. `sources` 가 없으면 모두 뺀다. */
export function omitImages(doc: string, sources?: readonly string[]): WithoutImages {
  const omitted = new Set<string>();
  const left = JSON.parse(doc, (_, node) => {
    if (node?.type !== "image") {
      return node;
    }
    const source = String(node.attrs?.src);
    if (sources !== undefined && !sources.includes(source.slice(0, REPORTED_LENGTH))) {
      return node;
    }
    omitted.add(source);
    return { type: "paragraph", ...(node.content && { content: node.content }) };
  });
  return { doc: JSON.stringify(left), omitted };
}
