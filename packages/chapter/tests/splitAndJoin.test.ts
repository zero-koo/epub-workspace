import { array, assert, nat, property } from "fast-check";
import { describe, expect, it } from "vitest";
import type { Block, ChapterDoc, ChapterNode, Mark } from "../src/index.js";
import { headingsOf, joinChapters, normalize, splitChapter, validateShape } from "../src/index.js";
import { chapterDocs } from "../src/testing.js";

const text = (value: string, ...marks: Mark[]) => ({
  type: "text" as const,
  text: value,
  ...(marks.length > 0 && { marks }),
});
const paragraph = (...content: (string | ReturnType<typeof text>)[]) => ({
  type: "paragraph" as const,
  ...(content.length > 0 && {
    content: content.map((part) => (typeof part === "string" ? text(part) : part)),
  }),
});
const ref = (id: string, label: string) => text(label, { type: "footnote", attrs: { id } });
const note = (id: string, ...content: (string | ReturnType<typeof text>)[]) => ({
  type: "footnote_block" as const,
  attrs: { id },
  content: [paragraph(...content)],
});
const image = (src: string, caption: string) => ({
  type: "image" as const,
  attrs: { src, alt: "" },
  content: [text(caption)],
});
const item = (...content: object[]) => ({ type: "list_item", content });
const docOf = (...content: object[]) => ({ type: "doc", content }) as unknown as ChapterDoc;

/** 저장할 수 있는 모양인지도 본다. */
const plain = (doc: ChapterDoc): unknown =>
  JSON.parse(JSON.stringify(normalize(validateShape(doc))));
const split = (doc: ChapterDoc, ...at: number[]) => splitChapter(doc, at)?.map(plain) ?? null;
const join = (first: ChapterDoc, second: ChapterDoc) => plain(joinChapters(first, second).doc);

/** 각주 블록과 참조의 번호를 뺀 글. */
function textOf(nodes: readonly ChapterNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text") {
        return node.marks?.some(({ type }) => type === "footnote") ? "" : node.text;
      }
      return node.type === "footnote_block" || !("content" in node)
        ? ""
        : textOf(node.content ?? []);
    })
    .join("");
}

const countOf = (nodes: readonly ChapterNode[], type: ChapterNode["type"]): number =>
  nodes.reduce(
    (sum, node) =>
      sum +
      (node.type === type ? 1 : 0) +
      ("content" in node ? countOf(node.content ?? [], type) : 0),
    0,
  );

describe("splitChapter", () => {
  it("문단의 가운데면 문단을 둘로 나누고, 처음과 끝이면 문단 사이에서 나눈다", () => {
    const doc = docOf(paragraph("가나"), paragraph("다라"));
    expect(split(doc, 0, 1)).toEqual([
      docOf(paragraph("가")),
      docOf(paragraph("나"), paragraph("다라")),
    ]);
    const between = [docOf(paragraph("가나")), docOf(paragraph("다라"))];
    expect(split(doc, 0, 2)).toEqual(between);
    expect(split(doc, 1, 0)).toEqual(between);
    expect(split(doc, 1)).toEqual(between);
  });

  it("맨 처음과 맨 끝, 빈 문단만 남는 자리, 각주 안에서는 나누지 않는다", () => {
    const doc = docOf(paragraph(), paragraph("가", ref("a", "1")), paragraph(), note("a", "각주"));
    for (const at of [[0, 0], [1, 0], [1, 2], [2, 0], [3, 0, 1], [9, 9], []]) {
      expect(splitChapter(doc, at)).toBeNull();
    }
  });

  it("커서가 빈 문단이면 그 문단은 앞에 남는다", () => {
    expect(split(docOf(paragraph("가"), paragraph(), paragraph("나")), 1, 0)).toEqual([
      docOf(paragraph("가"), paragraph()),
      docOf(paragraph("나")),
    ]);
  });

  it("인용과 목록은 양쪽에 남고 번호 목록은 번호가 이어진다", () => {
    const list = (start: number, ...content: object[]) => ({
      ...{ type: "ordered_list", attrs: { start }, content },
    });
    expect(
      split(
        docOf({
          type: "blockquote",
          content: [list(3, item(paragraph("가")), item(paragraph("나다")), item(paragraph("라")))],
        }),
        ...[0, 0, 1, 0, 1],
      ),
    ).toEqual([
      docOf({
        type: "blockquote",
        content: [list(3, item(paragraph("가")), item(paragraph("나")))],
      }),
      docOf({
        type: "blockquote",
        content: [list(5, item(paragraph("다")), item(paragraph("라")))],
      }),
    ]);
  });

  it("항목의 글과 그 아래 목록 사이면 뒤의 항목은 빈 문단으로 시작한다", () => {
    const inner = { type: "bullet_list", content: [item(paragraph("나"))] };
    expect(
      split(docOf({ type: "bullet_list", content: [item(paragraph("가"), inner)] }), 0, 0, 0, 1),
    ).toEqual([
      docOf({ type: "bullet_list", content: [item(paragraph("가"))] }),
      docOf({ type: "bullet_list", content: [item(paragraph(), inner)] }),
    ]);
  });

  it("캡션이면 이미지 뒤에서 나눈다", () => {
    const doc = docOf(paragraph("가"), image("a", "그림 설명"), paragraph("나"));
    expect(split(doc, 1, 2)).toEqual([
      docOf(paragraph("가"), image("a", "그림 설명")),
      docOf(paragraph("나")),
    ]);
  });

  it("루비와 각주 표시는 가르지 않고 그 뒤에서 나눈다", () => {
    const ruby = text("武林", { type: "ruby", attrs: { reading: "무림" } });
    expect(split(docOf(paragraph("가", ruby, "나")), 0, 2)).toEqual([
      docOf(paragraph("가", ruby)),
      docOf(paragraph("나")),
    ]);
    const notes = Array.from({ length: 12 }, (_, index) => `n${index + 1}`);
    const refs = notes.map((id, index) => paragraph("글", ref(id, `${index + 1}`), "끝"));
    const halves = split(docOf(...refs, ...notes.map((id) => note(id, id))), 11, 2);
    expect(halves?.[1]).toEqual(docOf(paragraph("끝")));
  });

  it("각주는 참조를 따라가고, 뒤 챕터의 번호는 1 부터다. 각주 안의 참조도 따라간다", () => {
    const doc = docOf(
      paragraph("가", ref("a", "1")),
      paragraph("나", ref("b", "2")),
      note("a", "앞"),
      note("b", "뒤", ref("c", "3")),
      note("c", "뒤의 뒤"),
      note("none", "참조 없음"),
    );
    expect(split(doc, 1)).toEqual([
      docOf(paragraph("가", ref("a", "1")), note("a", "앞"), note("none", "참조 없음")),
      docOf(paragraph("나", ref("b", "1")), note("b", "뒤", ref("c", "2")), note("c", "뒤의 뒤")),
    ]);
  });

  it("양쪽이 같은 각주를 가리키면 양쪽에 두고, 합치면 다시 하나다", () => {
    const doc = docOf(
      paragraph("가", ref("a", "1"), ref("b", "2")),
      paragraph("나", ref("b", "2"), ref("c", "3")),
      ...[note("a", "하나"), note("b", "둘"), note("c", "셋")],
    );
    const [head, tail] = splitChapter(doc, [1])!;
    expect(plain(tail)).toEqual(
      docOf(paragraph("나", ref("b", "1"), ref("c", "2")), note("b", "둘"), note("c", "셋")),
    );
    expect(join(head, tail)).toEqual(doc);
  });

  it.each([
    ["책 전체에 매긴 번호", "7", "8"],
    ["이어지지 않는 번호", "1", "5"],
    ["원본의 표시", "*", "[2]"],
  ])("%s는 고치지 않는다", (_, first, second) => {
    const doc = docOf(
      paragraph("가", ref("a", first)),
      paragraph("나", ref("b", second)),
      ...[note("a", "앞"), note("b", "뒤")],
    );
    expect(split(doc, 1)?.[1]).toEqual(docOf(paragraph("나", ref("b", second)), note("b", "뒤")));
  });

  it("어떤 글을 어디에서 나눠도 두 챕터가 저장할 수 있는 모양이고, 글과 이미지가 순서대로 모두 있다", async () => {
    let halved = 0;
    await assert(
      property(chapterDocs(), array(nat(6), { minLength: 1, maxLength: 6 }), (generated, at) => {
        const doc = validateShape(generated);
        const halves = splitChapter(doc, at);
        if (halves === null) {
          return;
        }
        halved += 1;
        const [head, tail] = halves.map(validateShape) as [ChapterDoc, ChapterDoc];
        const whole = textOf(doc.content);
        expect(textOf(head.content) + textOf(tail.content)).toBe(whole);
        const inBody = ({ content }: ChapterDoc) =>
          countOf(
            content.filter((node): node is Block => node.type !== "footnote_block"),
            "image",
          );
        expect(inBody(head) + inBody(tail)).toBe(inBody(doc));

        const joined = validateShape(joinChapters(head, tail).doc);
        expect(textOf(joined.content)).toBe(whole);
        expect(inBody(joined)).toBe(inBody(doc));
      }),
      { numRuns: 1000 },
    );
    expect(halved).toBeGreaterThan(100);
  });
});

describe("joinChapters", () => {
  it("순서대로 잇고, 이어진 글이 시작하는 블록의 번호를 준다", () => {
    const [first, second] = [docOf(paragraph("가"), paragraph()), docOf(paragraph("나"))];
    expect(joinChapters(first, second)).toEqual({
      doc: docOf(paragraph("가"), paragraph(), paragraph("나")),
      at: 2,
    });
  });

  it("나누고 이어도 정렬과 첨자가 그대로다", () => {
    const align = { align: "right" } as const;
    const doc = docOf(
      { ...paragraph("x", text("2", { type: "superscript" })), attrs: align },
      { type: "heading", attrs: { level: 2, ...align }, content: [text("장")] },
      { ...paragraph("H", text("2", { type: "subscript" })), attrs: align },
    );
    const [head, tail] = splitChapter(doc, [1])!;
    expect(join(head, tail)).toEqual(plain(doc));
  });

  it("쓰지 않은 챕터의 빈 문단은 잇지 않는다", () => {
    const [empty, written] = [docOf(paragraph()), docOf(paragraph("가"))];
    expect(join(empty, written)).toEqual(written);
    expect(join(written, empty)).toEqual(written);
    // 이을 글이 없으면 각주가 아니라 본문의 마지막 블록이다.
    const noted = docOf(paragraph("가"), paragraph("나", ref("a", "1")), note("a", "주"));
    expect(joinChapters(noted, empty).at).toBe(1);
    expect(join(empty, empty)).toEqual(empty);
  });

  it("겹치는 각주의 id 를 바꾸고 번호를 이어 붙인다", () => {
    const first = docOf(
      paragraph("가", ref("fn1", "1"), ref("n1", "2")),
      ...[note("fn1", "앞 하나"), note("n1", "앞 둘")],
    );
    const second = docOf(
      paragraph("나", ref("fn1", "1"), ref("star", "*"), ref("fn2", "2")),
      ...[note("fn1", "뒤 하나", ref("fn2", "2")), note("star", "별"), note("fn2", "뒤 둘")],
    );
    expect(join(first, second)).toEqual(
      docOf(
        paragraph("가", ref("fn1", "1"), ref("n1", "2")),
        paragraph("나", ref("n2", "3"), ref("star", "*"), ref("fn2", "4")),
        ...[note("fn1", "앞 하나"), note("n1", "앞 둘")],
        ...[note("n2", "뒤 하나", ref("fn2", "4")), note("star", "별"), note("fn2", "뒤 둘")],
      ),
    );
  });

  it("양쪽에 둔 각주가 뒤 챕터의 가운데에 있어도 번호가 빠지지 않는다", () => {
    const doc = docOf(
      paragraph("가", ref("a", "1"), ref("b", "2")),
      paragraph("나", ref("c", "3"), ref("a", "1"), ref("d", "4")),
      ...[note("a", "하나"), note("b", "둘"), note("c", "셋"), note("d", "넷")],
    );
    const [head, tail] = splitChapter(doc, [1])!;
    expect(join(head, tail)).toEqual(doc);
  });

  it("양쪽에 둔 각주가 앞 챕터에서 번호가 아니면 뒤의 번호를 겹치지 않게 매긴다", () => {
    const shared = note("s", "같은 주");
    const first = docOf(
      paragraph("가", ref("s", "*"), ref("a", "5")),
      ...[shared, note("a", "앞")],
    );
    const second = docOf(
      paragraph("나", ref("s", "5"), ref("b", "6")),
      ...[shared, note("b", "뒤")],
    );
    expect(join(first, second)).toEqual(
      docOf(
        ...[paragraph("가", ref("s", "*"), ref("a", "5"))],
        ...[paragraph("나", ref("s", "6"), ref("b", "7"))],
        ...[shared, note("a", "앞"), note("b", "뒤")],
      ),
    );
  });

  it("번호가 이미 앞 챕터보다 뒤면 그대로 둔다", () => {
    const first = docOf(paragraph("가", ref("a", "5")), note("a", "앞"));
    const second = docOf(paragraph("나", ref("b", "6")), note("b", "뒤"));
    expect(join(first, second)).toEqual(
      docOf(
        ...[paragraph("가", ref("a", "5")), paragraph("나", ref("b", "6"))],
        ...[note("a", "앞"), note("b", "뒤")],
      ),
    );
  });

  it("어떤 두 글을 이어도 저장할 수 있는 모양이고 글이 순서대로 모두 있다", async () => {
    await assert(
      property(chapterDocs(), chapterDocs(), (one, other) => {
        const [first, second] = [validateShape(one), validateShape(other)];
        const { content } = validateShape(joinChapters(first, second).doc);
        expect(textOf(content)).toBe(textOf(first.content) + textOf(second.content));
      }),
      { numRuns: 500 },
    );
  });
});

it("headingsOf 는 인용 안의 것까지 나오는 순서로 주고 각주 표시는 뺀다", () => {
  const heading = (...content: object[]) => ({ type: "heading", attrs: { level: 1 }, content });
  expect(
    headingsOf(
      docOf(
        heading(text("제1장"), ref("a", "1"), { type: "hard_break" }, text("봄")),
        paragraph("글"),
        {
          type: "blockquote",
          content: [heading(text("안쪽"))],
        },
      ),
    ),
  ).toEqual(["제1장 봄", "안쪽"]);
});
