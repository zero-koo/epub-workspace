/** 고른 글로 상용구를 만드는 일(docs/SCREENS.md §9.10, docs/ARCHITECTURE.md §5.8). */

import { normalize, validateShape } from "@epub/chapter";
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import type { EditorState, Selection } from "@tiptap/pm/state";
import { withFootnotes, withoutFootnotes } from "../formatting/footnoteClipboard.js";
import { nodeType } from "../formatting/schema.js";
import { isImage } from "../images/placement.js";

/** 저장하기 전의 상용구. */
export interface ClipDraft {
  /** 서버에 보낼 챕터 문서. */
  doc: string;
  /** 뺀 이미지의 수. */
  images: number;
  /** 함께 담은 각주의 수. */
  footnotes: number;
}

/** 이미지를 빼고 나면 담을 글이 없을 때는 `null` 이다. */
export function draftOf({ doc, schema, selection }: EditorState): ClipDraft | null {
  let images = 0;
  const withoutImages = (fragment: Fragment): Fragment =>
    Fragment.from(
      fragment.content.flatMap((node) => {
        if (isImage(node)) {
          images += 1;
          return node.content.size > 0
            ? nodeType(schema, "paragraph").create(null, node.content)
            : [];
        }
        const inside = withoutImages(node.content);
        // 이미지만 든 인용은 함께 뺀다.
        return node.content.size > 0 && inside.size === 0 ? [] : node.copy(inside);
      }),
    );

  const chosen = withFootnotes(new Slice(blocksIn(selection), 0, 0), doc);
  const empty = schema.topNodeType.createAndFill();
  if (empty === null) {
    throw new Error("빈 문서를 만들 수 없다");
  }
  const footnotes = new Map<string, Node>();
  const { content } = withoutFootnotes(
    new Slice(withoutImages(chosen.content), 0, 0),
    empty,
    footnotes,
  );
  if (!hasText(content)) {
    return null;
  }
  const clip = schema.topNodeType.create(
    null,
    filled(content).append(filled(Fragment.from([...footnotes.values()]))),
  );
  return {
    doc: JSON.stringify(normalize(validateShape(clip.toJSON()))),
    images,
    footnotes: footnotes.size,
  };
}

/** 고른 글을 블록으로 준다. 한 문단의 일부면 문단의 종류와 정렬은 담지 않는다. */
function blocksIn(selection: Selection): Fragment {
  const { $from, $to } = selection;
  const { parent } = $from;
  if (parent.isTextblock && $from.sameParent($to)) {
    const isPart = $from.parentOffset > 0 || $to.parentOffset < parent.content.size;
    // 캡션을 모두 골라도 고른 것은 글이지 이미지가 아니다.
    if (isPart || isImage(parent)) {
      const text = parent.content.cut($from.parentOffset, $to.parentOffset);
      return Fragment.from(nodeType(parent.type.schema, "paragraph").create(null, text));
    }
  }
  const { content: chosen } = selection.content().content;
  // 목록의 항목을 통째로 고르면 목록 없이 항목만 온다.
  if (chosen[0]?.type.name === "list_item") {
    return Fragment.from(parent.copy(Fragment.from(chosen)));
  }
  // 각주의 글만 골랐으면 보통 글로 담는다. 가리키는 참조가 없는 각주는 넣을 수 없다.
  return Fragment.from(
    chosen.every(({ type }) => type.name === "footnote_block")
      ? chosen.flatMap((block) => block.children)
      : chosen,
  );
}

const hasText = (content: Fragment): boolean => {
  let found = false;
  content.descendants((node) => {
    found ||= node.isText || node.type.name === "horizontal_rule";
  });
  return found;
};

/** 가운데부터 골라 모자란 것을 채운다. 안쪽 목록부터 고르면 바깥 항목의 첫 문단이 없다. */
const filled = (content: Fragment): Fragment =>
  Fragment.from(
    content.content.map((node) =>
      node.isLeaf || node.isTextblock
        ? node
        : (node.type.createAndFill(node.attrs, filled(node.content)) ?? node),
    ),
  );
