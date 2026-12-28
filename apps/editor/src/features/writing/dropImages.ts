import type { Editor } from "@tiptap/core";

/** 서버는 오류에 `src` 의 앞부분만 담는다. 코드 포인트로 센다(docs/ARCHITECTURE.md §9.3). */
const REPORTED_LENGTH = 64;

/** `sources` 의 이미지를 빼고 캡션을 문단으로 남긴다. 서버가 옛 본문을 되살릴 때와 같다. */
export function dropImages(editor: Editor, sources: readonly string[]): void {
  const { state } = editor;
  const { tr } = state;
  const { paragraph } = state.schema.nodes;
  state.doc.descendants((node, position) => {
    if (
      node.type.name === "image" &&
      sources.includes([...node.attrs.src].slice(0, REPORTED_LENGTH).join(""))
    ) {
      const at = tr.mapping.map(position);
      tr.replaceWith(at, at + node.nodeSize, paragraph?.create(null, node.content) ?? []);
      return false;
    }
    return true;
  });
  editor.view.dispatch(tr);
}
