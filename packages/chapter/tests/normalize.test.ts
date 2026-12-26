import { array, assert, nat, property } from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChapterDoc, ChapterNode, Inline, Mark } from "../src/index.js";
import { normalize, validateShape } from "../src/index.js";
import { chapterDocs } from "../src/testing.js";

/**
 * 문서의 뜻. `normalize` 를 쓰지 않고 따로 정한다.
 *
 * 글자마다 어떤 마크가 덮는지만 적는다. 텍스트를 어디서 나눴는지, 마크의 순서, 줄바꿈의 마크는 나타나지 않는다.
 */
function meaning(node: ChapterNode): unknown {
  if (node.type === "text") {
    const marks = (node.marks ?? [])
      .map((mark) => JSON.stringify([mark.type, "attrs" in mark ? mark.attrs : {}]))
      .toSorted();
    return Array.from(node.text, (character) => [character, ...marks]);
  }
  if (node.type === "hard_break") {
    return ["줄바꿈"];
  }
  const children = "content" in node ? (node.content ?? []) : [];
  return {
    type: node.type,
    attrs: "attrs" in node ? node.attrs : {},
    children: children.flatMap((child) =>
      child.type === "text" ? (meaning(child) as unknown[]) : [meaning(child)],
    ),
  };
}

const json = (doc: ChapterDoc) => JSON.stringify(normalize(doc));

/** 뜻은 그대로 두고 적는 방법만 바꾼다. `choices` 가 바꿀 곳을 정한다. */
function rewrite(doc: ChapterDoc, choices: readonly number[]): ChapterDoc {
  let turn = 0;
  const pick = (below: number) => {
    turn += 1;
    return (choices[turn % choices.length] ?? 0) % below;
  };
  const shuffle = (marks: readonly Mark[] = []) => {
    const at = pick(marks.length + 1);
    return [...marks.slice(at), ...marks.slice(0, at)].map((mark) =>
      "attrs" in mark && pick(2) === 0 ? { attrs: mark.attrs, type: mark.type } : mark,
    ) as Mark[];
  };
  const inline = (node: Inline): Inline[] => {
    if (node.type === "hard_break") {
      return [pick(2) === 0 ? { type: "hard_break" } : { ...node, marks: [{ type: "bold" }] }];
    }
    const characters = Array.from(node.text);
    const at = pick(characters.length + 1);
    return [characters.slice(0, at), characters.slice(at)]
      .filter((part) => part.length > 0)
      .map((part) => ({ text: part.join(""), marks: shuffle(node.marks), type: "text" }));
  };
  const visit = (node: ChapterNode): ChapterNode[] => {
    if (node.type === "text" || node.type === "hard_break") {
      return inline(node);
    }
    if (!("content" in node)) {
      return [node];
    }
    const { type, content = [], ...rest } = node;
    const attrs =
      "attrs" in rest ? { attrs: Object.fromEntries(Object.entries(rest.attrs).toReversed()) } : {};
    return [{ content: content.flatMap(visit), ...attrs, type } as ChapterNode];
  };
  return visit(doc)[0] as ChapterDoc;
}

const picks = array(nat(1000), { minLength: 1, maxLength: 20 });

describe("normalize 의 세 법칙", () => {
  it("두 번 해도 같다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        expect(json(normalize(doc))).toBe(json(doc));
      }),
    );
  });

  it("뜻이 같은 두 문서는 같은 JSON 이 된다", async () => {
    await assert(
      property(chapterDocs(), picks, (doc, choices) => {
        const other = rewrite(doc, choices);
        expect(meaning(other)).toEqual(meaning(doc));
        expect(json(other)).toBe(json(doc));
      }),
    );
  });

  it("뜻을 바꾸지 않는다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        expect(meaning(normalize(doc))).toEqual(meaning(doc));
      }),
    );
  });
});

describe("normalize", () => {
  it("결과도 validateShape 를 그대로 통과한다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        const normal = normalize(doc);
        expect(JSON.parse(JSON.stringify(validateShape(normal)))).toEqual(normal);
      }),
    );
  });

  it("나뉜 텍스트를 잇고, 마크를 늘 같은 순서로 두고, 줄바꿈의 마크와 빈 배열을 뺀다", () => {
    const doc: ChapterDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "가", marks: [{ type: "italic" }, { type: "bold" }] },
            { type: "text", text: "나", marks: [{ type: "bold" }, { type: "italic" }] },
            { type: "hard_break", marks: [{ type: "bold" }] },
            { type: "text", text: "다", marks: [] },
          ],
        },
        { type: "paragraph", content: [] },
      ],
    };
    expect(normalize(doc)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", marks: [{ type: "bold" }, { type: "italic" }], text: "가나" },
            { type: "hard_break" },
            { type: "text", text: "다" },
          ],
        },
        { type: "paragraph" },
      ],
    });
  });

  it("읽기가 다른 이웃한 루비는 잇지 않는다", () => {
    const ruby = (text: string, reading: string) => ({
      type: "text" as const,
      marks: [{ type: "ruby" as const, attrs: { reading } }],
      text,
    });
    const doc: ChapterDoc = {
      type: "doc",
      content: [{ type: "paragraph", content: [ruby("漢", "한"), ruby("字", "자")] }],
    };
    expect(normalize(doc)).toEqual(doc);
  });
});
