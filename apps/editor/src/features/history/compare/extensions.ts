import { Mark, Node } from "@tiptap/core";
import type { ChangeKind } from "./words.js";

const TAGS: Record<ChangeKind, [tag: string, attributes: Record<string, string>]> = {
  removed: ["del", {}],
  added: ["ins", {}],
  restyled: ["span", { class: "restyled" }],
};

const Change = Mark.create({
  name: "change",
  // 굵게나 루비보다 밖에 와야 이어진 다른 글이 한 번만 읽힌다.
  priority: 1000,
  addAttributes: () => ({ kind: { isRequired: true } }),
  renderHTML: ({ mark }) => [...TAGS[mark.attrs.kind as ChangeKind], 0],
});

const ChangeNote = Node.create({
  name: "change_note",
  group: "inline",
  inline: true,
  addAttributes: () => ({ text: { isRequired: true } }),
  renderHTML: ({ node }) => ["span", { class: "change-note" }, String(node.attrs.text)],
});

/** 바뀐 곳을 그리는 마크와 설명. 저장하는 챕터 문서에는 없다. */
export const changeExtensions = [Change, ChangeNote];
