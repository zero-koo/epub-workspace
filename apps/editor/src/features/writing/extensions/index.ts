import type { Extensions } from "@tiptap/core";
import { findExtensions } from "../../find/extensions.js";
import { formattingExtensions } from "../../formatting/extensions.js";
import { imageExtensions } from "../../images/extensions.js";

/** 원고 편집기의 확장 전부. */
export const writingExtensions: Extensions = [
  ...formattingExtensions,
  ...imageExtensions,
  ...findExtensions,
];
