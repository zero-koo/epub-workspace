import { Mark } from "@tiptap/core";
import { Bold as BaseBold } from "@tiptap/extension-bold";
import { Italic as BaseItalic } from "@tiptap/extension-italic";
import { Strike } from "@tiptap/extension-strike";
import { Underline as BaseUnderline } from "@tiptap/extension-underline";
import { toggleScript } from "../../formatting/marks.js";

/** `validateShape` 가 받는 스킴. 다른 주소는 붙여 넣을 때 글만 남는다. */
const LINK = /^(?:https?:|mailto:)/iu;

/** TipTap 은 `**굵게**` 도 바꾼다. 바꾸는 표시는 docs/SCREENS.md §9.2 의 다섯뿐이다. */
const NO_RULES = { addInputRules: () => [], addPasteRules: () => [] };

const Bold = BaseBold.extend(NO_RULES);
const Italic = BaseItalic.extend(NO_RULES);
const Underline = BaseUnderline.extend(NO_RULES);
const Strikethrough = Strike.extend({
  ...NO_RULES,
  name: "strikethrough",
  addKeyboardShortcuts() {
    return { "Mod-Shift-x": () => this.editor.commands.toggleStrike() };
  },
});

/** 읽기는 `<rt>` 에 보이지만 글이 아니다. */
const Ruby = Mark.create({
  name: "ruby",
  inclusive: false,
  addAttributes: () => ({ reading: { isRequired: true, rendered: false } }),
  parseHTML: () => [
    { tag: "rt", ignore: true },
    { tag: "rp", ignore: true },
    {
      tag: "ruby",
      getAttrs: (element) => {
        const reading = element.querySelector("rt")?.textContent ?? "";
        return reading === "" ? false : { reading };
      },
    },
  ],
  renderHTML: ({ mark }) => [
    "ruby",
    ["span", 0],
    ["rt", { contenteditable: "false" }, String(mark.attrs.reading)],
  ],
});

const Link = Mark.create({
  name: "link",
  excludes: "link footnote",
  inclusive: false,
  addAttributes: () => ({ href: { isRequired: true } }),
  parseHTML: () => [
    {
      tag: "a[href]",
      getAttrs: (element) => {
        const href = element.getAttribute("href") ?? "";
        return LINK.test(href) ? { href } : false;
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["a", { ...HTMLAttributes, rel: "noreferrer" }, 0],
});

const SCRIPTS = "superscript subscript";

/** 하나를 켜면 다른 하나가 꺼진다. 각주의 참조 표시에는 걸리지 않는다(`Footnote` 의 `excludes`). */
const script = (name: "superscript" | "subscript", tag: "sup" | "sub", key: string) =>
  Mark.create({
    name,
    excludes: SCRIPTS,
    parseHTML: () => [
      { tag: `${tag}:not([data-footnote])` },
      { style: `vertical-align=${tag === "sup" ? "super" : "sub"}` },
    ],
    renderHTML: () => [tag, 0],
    addKeyboardShortcuts() {
      return { [key]: () => toggleScript(this.editor, name) };
    },
  });

const Superscript = script("superscript", "sup", "Mod-.");
const Subscript = script("subscript", "sub", "Mod-,");

/** 본문의 각주 참조 표시. */
const Footnote = Mark.create({
  name: "footnote",
  excludes: `footnote link ${SCRIPTS}`,
  inclusive: false,
  addAttributes: () => ({ id: { isRequired: true, rendered: false } }),
  parseHTML: () => [
    { tag: "sup[data-footnote]", getAttrs: (element) => ({ id: element.dataset.footnote }) },
  ],
  renderHTML: ({ mark }) => ["sup", { "data-footnote": mark.attrs.id }, 0],
});

/**
 * 앞의 것이 화면에서 바깥에 온다. 루비가 가장 밖이라야 일부만 굵어도 읽기가 한 번 보인다. 저장할 때는 `normalize` 가
 * 순서를 맞춘다.
 */
export const marks = [
  Ruby,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Link,
  Footnote,
  Superscript,
  Subscript,
];
