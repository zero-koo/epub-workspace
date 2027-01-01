/**
 * 챕터 문서. ProseMirror 의 `Node.toJSON()` 이 주는 모양 그대로다. 이렇게 정한 이유는 docs/ARCHITECTURE.md §5.4 에 있다.
 *
 * 여기 있는 것을 바꾸면 스키마 버전이 오른다(`migrations.ts`).
 */

export type Mark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "underline" }
  | { type: "strikethrough" }
  /** 위첨자와 아래첨자는 함께 붙지 않는다. 각주의 참조 표시에도 붙지 않는다. */
  | { type: "superscript" }
  | { type: "subscript" }
  /** `reading` 은 이 마크가 덮은 글자 전체의 읽기다. */
  | { type: "ruby"; attrs: { reading: string } }
  | { type: "link"; attrs: { href: string } }
  /** 덮은 글자가 본문에 보이는 참조 표시(`1`, `*`)다. `id` 는 같은 문서의 `footnote_block` 을 가리킨다. */
  | { type: "footnote"; attrs: { id: string } };

export interface Text {
  type: "text";
  marks?: readonly Mark[];
  text: string;
}

/** 편집기는 줄바꿈에도 마크를 붙이지만 뜻이 없어 `validateShape` 가 뺀다. */
export interface HardBreak {
  type: "hard_break";
}

export type Inline = Text | HardBreak;

/** 적지 않으면 리더 앱이 정한다. */
export type Align = "left" | "center" | "right" | "justify";

export interface Paragraph {
  type: "paragraph";
  attrs?: { align?: Align };
  content?: readonly Inline[];
}

export interface Heading {
  type: "heading";
  attrs: { level: 1 | 2 | 3; align?: Align };
  content?: readonly Inline[];
}

/** 장면 전환. */
export interface HorizontalRule {
  type: "horizontal_rule";
}

export interface Blockquote {
  type: "blockquote";
  content: Blocks;
}

export interface OrderedList {
  type: "ordered_list";
  attrs: { start: number };
  content: readonly [ListItem, ...ListItem[]];
}

export interface BulletList {
  type: "bullet_list";
  content: readonly [ListItem, ...ListItem[]];
}

export interface ListItem {
  type: "list_item";
  content: readonly [Paragraph, ...Block[]];
}

/** `content` 가 캡션이다. `src` 는 저장된 문서에서 에셋 id 다. */
export interface Image {
  type: "image";
  attrs: { src: string; alt: string };
  content?: readonly Inline[];
}

export type Block =
  Paragraph | Heading | HorizontalRule | Blockquote | OrderedList | BulletList | Image;

/** 하나 이상의 블록. */
export type Blocks = readonly [Block, ...Block[]];

export interface FootnoteBlock {
  type: "footnote_block";
  attrs: { id: string };
  content: Blocks;
}

export interface ChapterDoc {
  type: "doc";
  /** 각주 블록은 모두 블록 뒤에 온다. 타입은 첫 자식이 블록인 것까지만 나타낸다. */
  content: readonly [Block, ...(Block | FootnoteBlock)[]];
}

export type ChapterNode = ChapterDoc | Block | ListItem | FootnoteBlock | Inline;
