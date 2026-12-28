import type { Extensions } from "@tiptap/core";
import { Gapcursor, Placeholder, UndoRedo } from "@tiptap/extensions";
import { findExtensions } from "../../find/extensions.js";
import { formattingExtensions } from "../../formatting/extensions.js";
import { imageExtensions } from "../../images/extensions.js";
import type { ImageUrls } from "../imageUrls.js";
import { imageNode } from "./image.js";
import { marks } from "./marks.js";
import { nodes } from "./nodes.js";

const placeholder = Placeholder.configure({
  placeholder: ({ node, pos }) =>
    pos === 0 && node.type.name === "paragraph" ? "여기에 이야기를 쓰세요" : "",
  showOnlyCurrent: false,
});

/** 원고 편집기의 확장 전부. 스키마는 docs/ARCHITECTURE.md §5.4 의 이름을 그대로 쓴다. */
export const writingExtensions = (images: ImageUrls): Extensions => [
  ...nodes,
  imageNode(images),
  ...marks,
  UndoRedo,
  Gapcursor,
  placeholder,
  ...formattingExtensions,
  ...imageExtensions,
  ...findExtensions,
];
