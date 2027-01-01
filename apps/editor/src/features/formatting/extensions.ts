import type { Extensions } from "@tiptap/core";
import { Selection } from "@tiptap/extensions";
import { Alignment } from "./alignment.js";
import { Footnotes } from "./footnotes.js";
import { CleanPaste } from "./paste.js";
import { TypedMarks } from "./typedMarks.js";

export const formattingExtensions: Extensions = [
  Alignment,
  TypedMarks,
  Footnotes,
  CleanPaste,
  // 읽기나 주소를 묻는 칸에 초점이 있는 동안에도 고른 글이 보인다.
  Selection.configure({ className: "selected-text" }),
];
