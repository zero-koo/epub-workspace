/** 문단과 제목의 정렬(docs/SCREENS.md §9.3). */

import { type Align, alignFrom } from "@epub/chapter";
import { type Editor, Extension } from "@tiptap/core";
import { Slice } from "@tiptap/pm/model";
import { type EditorState, Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { paragraphsIn } from "./blocks.js";

/** `auto` 는 정하지 않은 것이다. 챕터 문서에는 적지 않는다. */
export const ALIGNS = [
  { value: "auto", label: "읽는 앱에 맡기기" },
  { value: "left", label: "왼쪽" },
  { value: "center", label: "가운데" },
  { value: "right", label: "오른쪽" },
  { value: "justify", label: "양쪽" },
] as const satisfies readonly { value: Align | "auto"; label: string }[];

export type Alignment = (typeof ALIGNS)[number]["value"];

/** 고른 문단의 정렬. 섞여 있으면 `mixed`, 문단이 없으면 `null` 이다. */
export function alignmentOf(state: EditorState): Alignment | "mixed" | null {
  const found = new Set(
    paragraphsIn(state).map(
      (position): Alignment => state.doc.nodeAt(position)?.attrs.align ?? "auto",
    ),
  );
  const [alignment] = found;
  return found.size > 1 ? "mixed" : (alignment ?? null);
}

export function setAlignment({ state, view }: Editor, alignment: Alignment): void {
  const { tr } = state;
  for (const position of paragraphsIn(state)) {
    tr.setNodeAttribute(position, "align", alignment === "auto" ? null : alignment);
  }
  if (tr.docChanged) {
    view.dispatch(tr.scrollIntoView());
  }
}

/** 표의 `align` 은 표가 놓이는 자리다. */
const writtenAlign = (element: HTMLElement): string => {
  const attribute = element.nodeName === "TABLE" ? null : element.getAttribute("align");
  return element.style.textAlign || attribute || (element.nodeName === "CENTER" ? "center" : "");
};

/** 붙여 넣은 문단이나 그것을 감싼 요소가 정한 정렬. 가까운 것이 이긴다. */
export function readAlign(paragraph: HTMLElement): Align | null {
  for (let element: HTMLElement | null = paragraph; element; element = element.parentElement) {
    const align = alignFrom(writtenAlign(element));
    if (align !== undefined) {
      return align;
    }
  }
  return null;
}

/** ProseMirror 는 붙인 첫 문단의 글만 빈 문단에 옮긴다. 정렬이 있으면 문단째 바꿔 끼운다. */
function pasteAligned({ state, dispatch }: EditorView, slice: Slice): boolean {
  const { selection, tr } = state;
  const { parent } = selection.$from;
  const isIntoEmpty =
    selection.empty && parent.type.name === "paragraph" && parent.childCount === 0;
  const first = slice.content.firstChild;
  if (!(isIntoEmpty && slice.openStart === 1 && first?.attrs.align)) {
    return false;
  }
  const whole = new Slice(slice.content, 0, slice.openEnd);
  dispatch(
    tr.replaceSelection(whole).scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"),
  );
  return true;
}

/** 인라인 스타일이라 다른 편집기에 붙여도 정렬이 남는다. */
export const Alignment = Extension.create({
  name: "alignment",
  // 이미지 파일을 받거나 뺀 이미지를 알리는 확장이 먼저 듣는다.
  priority: 50,
  addGlobalAttributes: () => [
    {
      types: ["paragraph", "heading"],
      attributes: {
        align: {
          default: null,
          parseHTML: readAlign,
          renderHTML: ({ align }) => (align ? { style: `text-align: ${align}` } : {}),
        },
      },
    },
  ],
  addProseMirrorPlugins: () => [
    new Plugin({
      props: { handlePaste: (view, _event, slice) => pasteAligned(view, slice) },
    }),
  ],
});
