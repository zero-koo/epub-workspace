import { Extension, InputRule, wrappingInputRule } from "@tiptap/core";
import { insertSceneBreak } from "./blocks.js";
import { nodeType } from "./schema.js";

const HEADING = /^#{1,3}\s$/u;
const QUOTE = /^>\s$/u;
const BULLET = /^-\s$/u;
const NUMBER = /^1\.\s$/u;
const SCENE_BREAK = /^\*{3}$/u;

/** 문단에서만 듣는다. 이미지의 캡션에서 들으면 이미지가 제목으로 바뀐다. */
const inParagraph = (rule: InputRule): InputRule =>
  new InputRule({
    find: rule.find,
    handler: (typed) =>
      typed.state.doc.resolve(typed.range.from).parent.type.name === "paragraph"
        ? rule.handler(typed)
        : null,
  });

/** 줄 처음에 치는 표시(docs/SCREENS.md §9.2). 넣기 메뉴와 같은 것이 된다. */
export const TypedMarks = Extension.create({
  name: "typedMarks",
  addInputRules() {
    const { schema } = this.editor;
    return [
      new InputRule({
        find: HEADING,
        handler: ({ state: { tr }, range: { from, to }, match: [typed] }) => {
          const heading = nodeType(schema, "heading");
          const $from = tr.doc.resolve(from);
          const index = $from.index(-1);
          if (!$from.node(-1).canReplaceWith(index, index + 1, heading)) {
            return null;
          }
          const { align } = $from.parent.attrs;
          tr.delete(from, to).setBlockType(from, from, heading, {
            level: typed.trim().length,
            align,
          });
        },
      }),
      wrappingInputRule({ find: QUOTE, type: nodeType(schema, "blockquote") }),
      wrappingInputRule({ find: BULLET, type: nodeType(schema, "bullet_list") }),
      wrappingInputRule({ find: NUMBER, type: nodeType(schema, "ordered_list") }),
      new InputRule({
        find: SCENE_BREAK,
        handler: ({ state, range }) => {
          const { tr } = state;
          return insertSceneBreak(tr.delete(range.from, range.to)) ? undefined : null;
        },
      }),
    ].map(inParagraph);
  },
});
