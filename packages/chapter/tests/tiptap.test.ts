/** 편집기가 쓸 TipTap 위에서 이 문서 모양을 만들 수 있는지 본다. 편집기(Phase 4)의 확장도 이 스키마와 같아야 한다. */

import { getSchema, Mark, Node } from "@tiptap/core";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { assert, property } from "fast-check";
import { describe, expect, it } from "vitest";
import { normalize, validateShape } from "../src/index.js";
import { chapterDocs } from "../src/testing.js";

const required = (...names: string[]) => ({
  addAttributes: () => Object.fromEntries(names.map((name) => [name, { isRequired: true }])),
});

const schema = getSchema([
  Node.create({ name: "doc", topNode: true, content: "block+ footnote_block*" }),
  Node.create({
    name: "paragraph",
    group: "block",
    content: "inline*",
    addAttributes: () => ({ align: { default: null } }),
  }),
  Node.create({
    name: "heading",
    group: "block",
    content: "inline*",
    addAttributes: () => ({ level: { isRequired: true }, align: { default: null } }),
  }),
  Node.create({ name: "horizontal_rule", group: "block" }),
  Node.create({ name: "blockquote", group: "block", content: "block+" }),
  Node.create({
    name: "ordered_list",
    group: "block",
    content: "list_item+",
    ...required("start"),
  }),
  Node.create({ name: "bullet_list", group: "block", content: "list_item+" }),
  Node.create({ name: "list_item", content: "paragraph block*" }),
  Node.create({ name: "image", group: "block", content: "inline*", ...required("src", "alt") }),
  Node.create({ name: "footnote_block", content: "block+", ...required("id") }),
  Node.create({ name: "text", group: "inline" }),
  Node.create({ name: "hard_break", group: "inline", inline: true }),
  Mark.create({ name: "bold" }),
  Mark.create({ name: "italic" }),
  Mark.create({ name: "underline" }),
  Mark.create({ name: "strikethrough" }),
  Mark.create({ name: "ruby", ...required("reading") }),
  Mark.create({ name: "link", excludes: "link footnote", ...required("href") }),
  Mark.create({
    name: "footnote",
    excludes: "footnote link superscript subscript",
    ...required("id"),
  }),
  Mark.create({ name: "superscript", excludes: "superscript subscript" }),
  Mark.create({ name: "subscript", excludes: "superscript subscript" }),
]);

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

describe("TipTap 스키마", () => {
  it("정규형은 편집기에 들어갔다 나와도 그대로다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        const normal = normalize(validateShape(doc));
        const node = ProseMirrorNode.fromJSON(schema, normal);
        expect(() => node.check()).not.toThrow();
        expect(plain(normalize(validateShape(node.toJSON())))).toEqual(plain(normal));
      }),
    );
  });

  it("선택 영역 전체에 마크를 씌운 결과를 저장할 수 있다", async () => {
    const marks = [
      schema.mark("bold"),
      schema.mark("superscript"),
      schema.mark("ruby", { reading: "한자" }),
      schema.mark("link", { href: "https://example.com" }),
    ];
    await assert(
      property(chapterDocs(), (doc) => {
        const node = ProseMirrorNode.fromJSON(schema, normalize(doc));
        const edited = new Transform(node);
        for (const mark of marks) {
          edited.addMark(0, node.content.size, mark);
        }
        expect(() => validateShape(edited.doc.toJSON())).not.toThrow();
      }),
    );
  });

  it("각주를 줄바꿈까지 씌웠다가 글자와 각주 블록을 지워도 저장할 수 있다", () => {
    const footnote = schema.mark("footnote", { id: "n1" });
    const node = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("1"), schema.node("hard_break")]),
      schema.node("footnote_block", { id: "n1" }, [schema.node("paragraph")]),
    ]);
    const { doc } = new Transform(node)
      .addMark(1, 3, footnote)
      .delete(4, node.content.size)
      .delete(1, 2);
    expect(plain(doc.toJSON()).content[0].content[0].marks).toHaveLength(1);
    expect(plain(validateShape(doc.toJSON()))).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "hard_break" }] }],
    });
  });

  it("씌운 마크는 줄바꿈에도 붙고, 링크는 각주를 밀어낸다", () => {
    const footnote = schema.mark("footnote", { id: "n1" });
    const node = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("1", [footnote]), schema.node("hard_break")]),
      schema.node("footnote_block", { id: "n1" }, [schema.node("paragraph")]),
    ]);
    const link = { type: "link", attrs: { href: "https://example.com" } };
    const { doc } = new Transform(node).addMark(1, 3, schema.mark("link", link.attrs));
    expect(plain(doc.firstChild?.toJSON())).toEqual({
      type: "paragraph",
      attrs: { align: null },
      content: [
        { type: "text", marks: [link], text: "1" },
        { type: "hard_break", marks: [link] },
      ],
    });
  });
});
