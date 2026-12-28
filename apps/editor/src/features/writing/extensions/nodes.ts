import { Node } from "@tiptap/core";
import { Blockquote as BaseBlockquote } from "@tiptap/extension-blockquote";
import { HardBreak as BaseHardBreak } from "@tiptap/extension-hard-break";
import { Heading as BaseHeading } from "@tiptap/extension-heading";
import { HorizontalRule as BaseHorizontalRule } from "@tiptap/extension-horizontal-rule";
import {
  BulletList as BaseBulletList,
  ListItem as BaseListItem,
  OrderedList as BaseOrderedList,
  ListKeymap,
} from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";

const ITEM = "list_item";
const BULLETS = "bullet_list";
const NUMBERS = "ordered_list";
const MAX_LIST_START = 2_147_483_647;

/** 줄 처음에 치는 표시는 `features/formatting` 이 맡는다. */
const NO_RULES = { addInputRules: () => [] };

const Document = Node.create({ name: "doc", topNode: true, content: "block+ footnote_block*" });

const Heading = BaseHeading.extend(NO_RULES).configure({ levels: [1, 2, 3] });
const Blockquote = BaseBlockquote.extend(NO_RULES);
const HorizontalRule = BaseHorizontalRule.extend({ ...NO_RULES, name: "horizontal_rule" });
const HardBreak = BaseHardBreak.extend({ name: "hard_break" });
const BulletList = BaseBulletList.extend({ ...NO_RULES, name: BULLETS }).configure({
  itemTypeName: ITEM,
});
const OrderedList = BaseOrderedList.extend({
  ...NO_RULES,
  name: NUMBERS,
  // TipTap 의 `type` 은 챕터 문서에 없다.
  addAttributes: () => ({ start: { default: 1, parseHTML: readStart } }),
}).configure({ itemTypeName: ITEM });
const ListItem = BaseListItem.extend({ name: ITEM }).configure({
  bulletListTypeName: BULLETS,
  orderedListTypeName: NUMBERS,
});
const ListKeys = ListKeymap.configure({
  listTypes: [{ itemName: ITEM, wrapperNames: [BULLETS, NUMBERS] }],
});

const FootnoteBlock = Node.create({
  name: "footnote_block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes: () => ({ id: { isRequired: true, rendered: false } }),
  parseHTML: () => [
    {
      tag: "aside[data-footnote-block]",
      getAttrs: (element) => ({ id: element.dataset.footnoteBlock }),
    },
  ],
  renderHTML: ({ node }) => ["aside", { "data-footnote-block": node.attrs.id }, 0],
});

function readStart(list: HTMLElement): number {
  const start = Number(list.getAttribute("start") ?? 1);
  return Number.isInteger(start) && Math.abs(start) <= MAX_LIST_START ? start : 1;
}

/** 챕터 문서의 노드(docs/ARCHITECTURE.md §5.4). 이미지는 주소가 필요해 `image.ts` 에 따로 있다. */
export const nodes = [
  Document,
  Paragraph,
  Text,
  Heading,
  Blockquote,
  HorizontalRule,
  HardBreak,
  BulletList,
  OrderedList,
  ListItem,
  ListKeys,
  FootnoteBlock,
];
