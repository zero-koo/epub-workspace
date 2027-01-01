import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { isImage } from "../images/placement.js";

/** 챕터의 `nth` 번째 이미지를 고르고 원고에 초점을 둔다. 바로 설명을 적을 수 있다. 그 사이 없어졌으면 그대로 둔다. */
export function goToImage({ state, view }: Editor, nth: number): void {
  const places: number[] = [];
  state.doc.descendants((node, position) => {
    if (isImage(node)) {
      places.push(position);
    }
    return !node.isTextblock;
  });
  const place = places[nth - 1];
  if (place === undefined) {
    return;
  }
  view.focus();
  view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, place)));
  const element = view.nodeDOM(place);
  if (element instanceof Element) {
    // 아래에 설명을 적는 메뉴가 뜬다.
    element.scrollIntoView({ block: "center" });
  }
}
