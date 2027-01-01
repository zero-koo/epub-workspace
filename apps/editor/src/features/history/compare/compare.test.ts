import type { Block, ChapterDoc, Inline, Mark } from "@epub/chapter";
import { normalize } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import { array, assert, boolean, constantFrom, integer, property, tuple } from "fast-check";
import { describe, expect, it } from "vitest";
import { type ComparedNode, compare } from "./compare.js";
import { type Box, rebuild } from "./leaves.js";

const text = (value: string, ...marks: Mark[]): Inline =>
  marks.length === 0 ? { type: "text", text: value } : { type: "text", text: value, marks };
const paragraph = (...content: (string | Inline)[]): Block => ({
  type: "paragraph",
  content: content
    .filter((piece) => piece !== "")
    .map((piece) => (typeof piece === "string" ? text(piece) : piece)),
});
const doc = (...blocks: (string | Block)[]): ChapterDoc => ({
  type: "doc",
  content: blocks.map((block) =>
    typeof block === "string" ? paragraph(block) : block,
  ) as unknown as ChapterDoc["content"],
});
const note = (id: string, value: string) =>
  ({ type: "footnote_block", attrs: { id }, content: [paragraph(value)] }) as const;
const withNotes = (body: ChapterDoc, ...notes: ReturnType<typeof note>[]): ChapterDoc => ({
  ...body,
  content: [...body.content, ...notes] as unknown as ChapterDoc["content"],
});
const list = (...items: string[]): Block => ({
  type: "bullet_list",
  content: items.map((item) => ({ type: "list_item", content: [paragraph(item)] })) as never,
});

const SIGNS = { removed: ["[-", "-]"], added: ["{+", "+}"], restyled: ["<~", "~>"] } as const;

/** 지운 글은 `[-…-]`, 새 글은 `{+…+}`, 서식만 바뀐 글은 `<~…~>`, 설명은 `(…)` 로 적는다. 블록마다 한 줄이다. */
function lines(node: ComparedNode): string[] {
  const change = node.marks?.find((mark) => mark.type === "change");
  const [open, close] = change?.type === "change" ? SIGNS[change.attrs.kind] : (["", ""] as const);
  const sign = (value: string) => `${open}${value}${close}`;
  switch (node.type) {
    case "text":
      return [sign(node.text ?? "")];
    case "change_note":
      return [sign(`(${(node.attrs as { text: string }).text})`)];
    case "hard_break":
      return [sign("↵")];
    case "paragraph":
    case "heading":
      return [inlinesIn(node)];
    case "horizontal_rule":
      return [sign("---")];
    case "image":
      return [sign(`그림 ${inlinesIn(node)}`)];
    default:
      return (node.content ?? [])
        .flatMap(lines)
        .map((line) => (node.type === "doc" ? line : `${node.type} ${line}`));
  }
}
const inlinesIn = ({ content = [] }: ComparedNode): string =>
  content
    .flatMap(lines)
    .join("")
    .replaceAll("-][-", "")
    .replaceAll("+}{+", "")
    .replaceAll("~><~", "");

function look(before: ChapterDoc, after: ChapterDoc) {
  const { doc: compared, places } = compare(before, after);
  return { places, lines: lines(compared) };
}

describe("낱말", () => {
  it("오너가 확인한 시안의 글이 시안처럼 나뉜다", () => {
    const before = doc(
      "비가 그친 골목에 가로등이 모두 켜졌다.",
      "서윤은 우산을 접고 오래된 문 앞에 섰다. 문패는 떨어지고 없었다.",
      "“늦었네, 서윤아.”",
      "문 너머에서 들려온 목소리는 그대로였다.",
    );
    const after = doc(
      "비가 그친 골목에 가로등이 하나씩 켜졌다.",
      "서윤은 우산을 접고 오래된 문 앞에 섰다. 문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다.",
      "“늦었네, 서윤아.”",
      "문 너머에서 들려온 목소리는 칠 년 전 그대로였다.",
    );
    expect(look(before, after)).toEqual({
      places: 3,
      lines: [
        "비가 그친 골목에 가로등이 [-모두-]{+하나씩+} 켜졌다.",
        "서윤은 우산을 접고 오래된 문 앞에 섰다. [-문패는 떨어지고 없었다-]{+문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다+}.",
        "“늦었네, 서윤아.”",
        "문 너머에서 들려온 목소리는 {+칠 년 전 +}그대로였다.",
      ],
    });
  });

  it.each([
    [
      "조사만 바뀌면 낱말째 보인다",
      "서윤은 오래된 문을 천천히 열었다.",
      "서윤이 오래된 문을 천천히 열었다.",
      "[-서윤은-]{+서윤이+} 오래된 문을 천천히 열었다.",
    ],
    [
      "뺀 문장은 뒤의 띄어쓰기와 함께 빠진다",
      "해가 졌다. 바람이 불었다. 별이 떴다.",
      "해가 졌다. 별이 떴다.",
      "해가 졌다. [-바람이 불었다. -]별이 떴다.",
    ],
    ["부호만 바뀐다", "네.", "네!", "네[-.-]{+!+}"],
    [
      "띄어쓰기를 고친다",
      "이제는 할수 있다고 했다.",
      "이제는 할 수 있다고 했다.",
      "이제는 [-할수-]{+할 수+} 있다고 했다.",
    ],
  ])("%s", (_, before, after, expected) => {
    expect(look(doc(before), doc(after))).toEqual({ places: 1, lines: [expected] });
  });
});

describe("문단", () => {
  it("아주 다른 문단은 그때 글을 모두 보인 뒤에 지금 글을 보이고 한 곳으로 센다", () => {
    expect(
      look(
        doc("앞 문단은 그대로다.", "전혀 다른 이야기가 있었다.", "그래서 떠났다."),
        doc("앞 문단은 그대로다.", "봄이 오자 강물이 불었다.", "사공은 노를 저었다."),
      ),
    ).toEqual({
      places: 1,
      lines: [
        "앞 문단은 그대로다.",
        "[-전혀 다른 이야기가 있었다.-]",
        "[-그래서 떠났다.-]",
        "{+봄이 오자 강물이 불었다.+}",
        "{+사공은 노를 저었다.+}",
      ],
    });
  });

  it("빈 문단이 끼어 있어도 고친 문단을 제 짝과 견준다", () => {
    expect(
      look(
        doc("한 사람이 왔다.", "", "문을 두드렸다."),
        doc("새로 쓴 도입부다.", "", "한 사람이 다시 왔다.", "", "문을 두드렸다."),
      ),
    ).toEqual({
      places: 2,
      lines: [
        "{+새로 쓴 도입부다.+}",
        "{+(빈 문단)+}",
        "한 사람이 {+다시 +}왔다.",
        "",
        "문을 두드렸다.",
      ],
    });
  });

  it("나눈 문단은 글을 지웠다 쓴 것이 아니라 나눈 것이다", () => {
    const before = doc("그는 창밖을 보았다. 눈이 내리고 있었다. “벌써 겨울이네.”", "끝 문단이다.");
    expect(
      look(
        before,
        doc("그는 창밖을 보았다.", "눈이 내리고 있었다.", "", "“벌써 겨울이네.”", "끝 문단이다."),
      ),
    ).toEqual({
      places: 2,
      lines: [
        "그는 창밖을 보았다.[- -]{+(문단 나눔)+}",
        "눈이 내리고 있었다.[- -]{+(문단 나눔)+}",
        "{+(문단 나눔)+}",
        "“벌써 겨울이네.”",
        "끝 문단이다.",
      ],
    });
  });

  it("합친 문단은 합친 자리에 적는다", () => {
    expect(
      look(
        doc("그는 창밖을 보았다.", "눈이 내리고 있었다."),
        doc("그는 창밖을 보았다. 눈이 내리고 있었다."),
      ),
    ).toEqual({
      places: 1,
      lines: ["그는 창밖을 보았다.[-(문단 합침)-]{+ +}눈이 내리고 있었다."],
    });
  });

  it("제목을 앞 문단에 합치면 제목이 아니게 된 것도 적는다", () => {
    const heading: Block = {
      type: "heading",
      attrs: { level: 2 },
      content: [text("눈이 내렸다.")],
    };
    expect(
      look(doc("그는 창밖을 보았다.", heading), doc("그는 창밖을 보았다. 눈이 내렸다.")).lines,
    ).toEqual(["<~(제목 2 → 본문)~>그는 창밖을 보았다.[-(문단 합침)-]{+ +}눈이 내렸다."]);
  });

  it("옮긴 문단은 두 자리에 모두 옮긴 글이라고 적는다", () => {
    const moved = "첫째 문단이 여기 있다.";
    const rest = ["둘째 문단은 조금 길다.", "셋째 문단이다."];
    expect(look(doc(moved, ...rest), doc(...rest, moved))).toEqual({
      places: 2,
      lines: [
        "[-첫째 문단이 여기 있다.(옮긴 글)-]",
        ...rest,
        "{+첫째 문단이 여기 있다.(옮긴 글)+}",
      ],
    });
  });

  it("목록에서 뺀 항목은 그 목록 안에 보인다", () => {
    const { lines: seen } = look(
      doc(list("사과를 샀다", "배를 샀다", "감을 샀다")),
      doc(list("사과를 샀다", "감을 샀다")),
    );
    expect(seen).toEqual([
      "bullet_list list_item 사과를 샀다",
      "bullet_list list_item [-배를 샀다-]",
      "bullet_list list_item 감을 샀다",
    ]);
  });
});

describe("서식, 이미지, 각주만 바뀐 곳", () => {
  const link = (href: string): Mark => ({ type: "link", attrs: { href } });

  it.each<[string, Inline, Inline, string]>([
    ["굵게", text("오래된"), text("오래된", { type: "bold" }), "<~오래된(굵게 넣음)~>"],
    ["기울임", text("오래된", { type: "italic" }), text("오래된"), "<~오래된(기울임 뺌)~>"],
    ["위첨자", text("2"), text("2", { type: "superscript" }), "<~2(위첨자 넣음)~>"],
    [
      "첨자 바꿈",
      text("2", { type: "superscript" }),
      text("2", { type: "subscript" }),
      "<~2(위첨자 뺌 · 아래첨자 넣음)~>",
    ],
    [
      "루비",
      text("武林", { type: "ruby", attrs: { reading: "무림" } }),
      text("武林", { type: "ruby", attrs: { reading: "강호" } }),
      "<~武林(루비 바뀜)~>",
    ],
    [
      "링크",
      text("여기", link("https://a.example")),
      text("여기", link("https://b.example")),
      "<~여기(링크 바뀜)~>",
    ],
  ])("%s", (_, before, after, expected) => {
    const around = (inlines: Inline) => doc(paragraph("그 ", inlines, " 문"));
    expect(look(around(before), around(after))).toEqual({
      places: 1,
      lines: [`그 ${expected} 문`],
    });
  });

  it("낱말의 일부만 굵게 해도 그 글자만 표시한다", () => {
    const bold: Mark = { type: "bold" };
    expect(look(doc("서윤은 웃었다."), doc(paragraph(text("서윤", bold), "은 웃었다.")))).toEqual({
      places: 1,
      lines: ["<~서윤(굵게 넣음)~>은 웃었다."],
    });
  });

  it("문단의 종류가 바뀌면 무엇에서 무엇으로 바뀌었는지 적는다", () => {
    const content = [text("돌아온 사람")];
    expect(
      look(doc("돌아온 사람"), doc({ type: "heading", attrs: { level: 2 }, content })).lines,
    ).toEqual(["<~(본문 → 제목 2)~>돌아온 사람"]);
    expect(
      look(doc("돌아온 사람"), doc({ type: "blockquote", content: [paragraph("돌아온 사람")] })),
    ).toEqual({ places: 1, lines: ["blockquote <~(본문 → 인용)~>돌아온 사람"] });
  });

  it("정렬만 바뀐 문단과 제목은 무엇에서 무엇으로 바뀌었는지 적는다", () => {
    const aligned = (align: "center" | "right"): Block => ({
      type: "paragraph",
      attrs: { align },
      content: [text("돌아온 사람")],
    });
    expect(look(doc("돌아온 사람"), doc(aligned("center")))).toEqual({
      places: 1,
      lines: ["<~(정렬 읽는 앱에 맡기기 → 정렬 가운데)~>돌아온 사람"],
    });
    expect(
      look(
        doc(aligned("center")),
        doc({
          type: "heading",
          attrs: { level: 1, align: "right" },
          content: [text("돌아온 사람")],
        }),
      ).lines,
    ).toEqual(["<~(본문 → 제목 1 · 정렬 가운데 → 정렬 오른쪽)~>돌아온 사람"]);
  });

  it("나눈 뒤 둘째 문단만 정렬해도 그 문단에 적는다", () => {
    expect(
      look(
        doc("그는 창밖을 보았다. 눈이 내리고 있었다."),
        doc("그는 창밖을 보았다.", {
          type: "paragraph",
          attrs: { align: "center" },
          content: [text("눈이 내리고 있었다.")],
        }),
      ).lines,
    ).toEqual([
      "그는 창밖을 보았다.[- -]{+(문단 나눔)+}",
      "<~(정렬 읽는 앱에 맡기기 → 정렬 가운데)~>눈이 내리고 있었다.",
    ]);
  });

  it("번호 목록의 시작 번호가 바뀌면 첫 항목에 한 번 적는다", () => {
    const from = (start: number): Block => ({
      type: "ordered_list",
      attrs: { start },
      content: ["가나", "다라"].map((item) => ({
        type: "list_item",
        content: [paragraph(item)],
      })) as never,
    });
    expect(look(doc(from(1)), doc(from(5))).lines).toEqual([
      "ordered_list list_item <~(시작 번호 1 → 5)~>가나",
      "ordered_list list_item 다라",
    ]);
  });

  it("글은 그대로 두고 목록, 항목, 인용만 나누거나 합쳐도 적는다", () => {
    const quote = (...paragraphs: string[]): Block => ({
      type: "blockquote",
      content: paragraphs.map((value) => paragraph(value)) as never,
    });
    const oneItem: Block = {
      type: "bullet_list",
      content: [{ type: "list_item", content: [paragraph("가나"), paragraph("다라")] }] as never,
    };
    expect(look(doc(oneItem), doc(list("가나", "다라")))).toEqual({
      places: 1,
      lines: ["bullet_list list_item 가나", "bullet_list list_item <~(항목 나눔)~>다라"],
    });
    expect(look(doc(list("가나", "다라")), doc(list("가나"), list("다라"))).lines[1]).toBe(
      "bullet_list list_item <~(목록 나눔)~>다라",
    );
    expect(look(doc(quote("가나"), quote("다라")), doc(quote("가나", "다라")))).toEqual({
      places: 1,
      lines: ["blockquote 가나", "blockquote <~(인용 합침)~>다라"],
    });
  });

  it("장면 전환을 인용에 넣은 것도 적는다", () => {
    const rule: Block = { type: "horizontal_rule" };
    expect(
      look(doc("앞", rule), doc("앞", { type: "blockquote", content: [rule] as never })),
    ).toEqual({ places: 1, lines: ["앞", "blockquote <~(본문 → 인용)~>", "blockquote ---"] });
  });

  it("루비의 일부만 굵게 해도 루비는 하나로 남는다", () => {
    const ruby: Mark = { type: "ruby", attrs: { reading: "무림" } };
    const before = doc(paragraph(text("武林", ruby), "이다."));
    const after = doc(paragraph(text("武", { type: "bold" }, ruby), text("林", ruby), "이다."));
    expect(look(before, after)).toEqual({ places: 1, lines: ["<~武林(굵게 넣음)~>이다."] });
  });

  it("바꾼 이미지, 설명만 고친 이미지, 뺀 장면 전환을 적는다", () => {
    const image = (src: string, alt: string): Block => ({
      type: "image",
      attrs: { src, alt },
      content: [text("강가")],
    });
    expect(look(doc("앞", image("a", "")), doc("앞", image("b", "")))).toEqual({
      places: 1,
      lines: ["앞", "[-(뺀 이미지)-]", "[-그림 강가-]", "{+(새 이미지)+}", "{+그림 강가+}"],
    });
    expect(look(doc(image("a", "강")), doc(image("a", "저녁 강")))).toEqual({
      places: 1,
      lines: ["그림 <~(이미지 설명 바뀜)~>강가"],
    });
    expect(look(doc("앞", { type: "horizontal_rule" }, "뒤"), doc("앞", "뒤")).lines).toEqual([
      "앞",
      "[-(뺀 장면 전환)-]",
      "[-----]",
      "뒤",
    ]);
  });

  const reference = (id: string, number: string) =>
    text(number, { type: "footnote", attrs: { id } });

  it("각주의 글만 바뀌면 각주 자리에 보인다", () => {
    const body = doc(paragraph("무림", reference("n", "1"), "이다."));
    expect(
      look(withNotes(body, note("n", "무인의 세계")), withNotes(body, note("n", "무인의 사회"))),
    ).toEqual({
      places: 1,
      lines: ["무림1이다.", "footnote_block 무인의 [-세계-]{+사회+}"],
    });
  });

  it("앞에 각주를 넣어 번호가 밀린 것은 달라진 곳이 아니다", () => {
    const before = withNotes(
      doc(paragraph("강호", reference("b", "9"), "와 협객")),
      note("b", "세상"),
    );
    const after = withNotes(
      doc(paragraph("강호", reference("b", "10"), "와 협객", reference("c", "11"))),
      note("b", "세상"),
      note("c", "의로운 사람"),
    );
    expect(look(before, after)).toEqual({
      places: 2,
      lines: ["강호10와 협객{+11+}", "footnote_block 세상", "footnote_block {+의로운 사람+}"],
    });
  });

  it("짧은 문단에 각주를 달아도 각주만 새것이다", () => {
    const id = "footnote-0123456789abcdef01234567";
    expect(
      look(
        doc("그는 강호로 떠났다."),
        withNotes(doc(paragraph("그는 강호", reference(id, "1"), "로 떠났다.")), note(id, "세상")),
      ).lines,
    ).toEqual(["그는 강호{+1+}로 떠났다.", "footnote_block {+세상+}"]);
  });

  it("내용이 같은 각주 둘을 잘라 붙여도 다른 곳이 없다", () => {
    const named = (one: string, other: string) =>
      withNotes(
        doc(paragraph("무림", reference(one, "1"), "과 강호", reference(other, "2"))),
        note(one, "앞의 책"),
        note(other, "앞의 책"),
      );
    expect(look(named("a", "b"), named("c", "e")).places).toBe(0);
  });

  it("줄바꿈을 `break` 라는 이름의 각주로 바꿔도 줄바꿈을 지운 것이 보인다", () => {
    const body = (inline: Inline) =>
      withNotes(doc(paragraph("무림", inline, "이다.")), note("break", "세상"));
    expect(look(body({ type: "hard_break" }), body(reference("break", "1"))).lines[0]).toBe(
      "무림[-↵-]{+1+}이다.",
    );
  });

  it("잘라 붙여 새 이름을 받은 각주는 같은 각주다", () => {
    const named = (id: string) =>
      withNotes(doc(paragraph("무림", reference(id, "1"))), note(id, "무인의 세계"));
    expect(look(named("old"), named("new")).places).toBe(0);
  });
});

/** 견준 글에서 `dropped` 쪽에만 있는 것을 뺀다. 지운 것만 들었던 목록과 인용도 사라진다. */
function without(dropped: "removed" | "added", node: ComparedNode): ComparedNode[] {
  const marks = node.marks ?? [];
  const isDropped = ({ marks: changes = [] }: ComparedNode) =>
    changes.some((mark) => mark.type === "change" && mark.attrs.kind === dropped);
  const isWhole = node.content !== undefined && node.content.length > 0;
  if (
    isDropped(node) ||
    node.type === "change_note" ||
    (isWhole && node.type !== "image" && node.content?.every(isDropped))
  ) {
    return [];
  }
  const { content, marks: _, ...rest } = node;
  const kept = content?.flatMap((child) => without(dropped, child));
  const isBox = /quote$|list|^footnote_block$/u.test(node.type);
  if (isBox && kept?.length === 0) {
    return [];
  }
  const own = marks.filter((mark) => mark.type !== "change");
  return [
    {
      ...rest,
      ...(kept === undefined ? {} : { content: kept }),
      ...(own.length === 0 ? {} : { marks: own }),
    },
  ];
}

const bodyOf = ({ content }: ChapterDoc): ChapterDoc => ({
  type: "doc",
  content: content.filter(({ type }) => type !== "footnote_block") as never,
});
/** 글만 잇는다. 번호로 된 각주 표시는 지금의 번호로 보이므로 뺀다. */
const plain = ({ text: own = "", marks = [], content = [] }: ComparedNode): string =>
  /^\d+$/u.test(own) && marks.some(({ type }) => type === "footnote")
    ? ""
    : own + content.map(plain).join("");

describe("어떤 두 글이든", () => {
  it("같은 글이면 다른 곳이 없고 그대로 보인다", async () => {
    await assert(
      property(chapterDocs(), (written) => {
        const { places, doc: compared, hasRestyled } = compare(written, written);
        expect({ places, hasRestyled }).toEqual({ places: 0, hasRestyled: false });
        expect(normalize(compared as ChapterDoc)).toEqual(normalize(written));
      }),
    );
  });

  it("글이 같아도 묶인 모양이 다르면 다른 곳이 있다", async () => {
    const kinds = constantFrom<Box["type"] | null>(null, "blockquote", "bullet_list");
    const shapes = array(tuple(kinds, boolean(), boolean()), { minLength: 4, maxLength: 4 });
    type Shape = readonly [Box["type"] | null, joinsBox: boolean, joinsItem: boolean];
    /** 문단 넷을 앞 문단의 틀에 함께 넣거나 새 틀에 넣는다. */
    const built = (written: readonly Shape[]): ChapterDoc => {
      let last: Box[] = [];
      const items = written.map(([type, joinsBox, joinsItem], at) => {
        const [lastBox, lastItem] = last;
        const box = joinsBox && lastBox?.type === type ? lastBox : type && { type };
        const item =
          joinsItem && box === lastBox && lastItem ? lastItem : { type: "list_item" as const };
        last = [box, type === "bullet_list" ? item : null].filter((each) => each !== null);
        return { node: paragraph(`${at}째 문단`) as ComparedNode, boxes: last };
      });
      const content = rebuild(items, (box, children) => ({ ...box, content: children }));
      return { type: "doc", content: content as never };
    };
    await assert(
      property(shapes, shapes, (one, other) => {
        const [before, after] = [built(one), built(other)];
        const isSame = JSON.stringify(before) === JSON.stringify(after);
        expect(compare(before, after).places === 0).toBe(isSame);
      }),
      { numRuns: 1000 },
    );
  });

  it("새 글을 빼면 그때 글이, 지운 글을 빼면 지금 글이 남는다", async () => {
    await assert(
      property(
        chapterDocs(),
        chapterDocs(),
        array(boolean(), { minLength: 1 }),
        integer({ min: 0, max: 5 }),
        (one, other, keeps, cut) => {
          const before = bodyOf(one);
          const kept = before.content.filter((_, at) => keeps[at % keeps.length]);
          const after: ChapterDoc = {
            type: "doc",
            content: [...kept.slice(0, cut), ...bodyOf(other).content, ...kept.slice(cut)] as never,
          };
          const { doc: compared } = compare(before, after);
          const [now] = without("removed", compared);
          const [old] = without("added", compared);
          expect(normalize(now as ChapterDoc)).toEqual(normalize(after));
          expect(plain(old!)).toBe(plain(before));
        },
      ),
      { numRuns: 300 },
    );
  });
});

it("25만 자를 모두 고쳐도 몇 초 안에 끝난다", () => {
  const sentence = "비가 그친 골목에 가로등이 하나씩 켜졌다 ";
  const long = Array.from({ length: 5600 }, (_, at) => `${sentence.repeat(2)}${at}`);
  const start = performance.now();
  const { places } = compare(
    doc(...long),
    doc(...long.map((line) => line.replaceAll("가로등", "네온등"))),
  );
  expect(places).toBe(2 * long.length);
  expect(performance.now() - start).toBeLessThan(10_000);
});

it("한 문단이 25만 자여도 고친 낱말만 보인다", () => {
  const long = "비가 그친 골목에 가로등이 켜졌다. ".repeat(13_000);
  const { doc: compared, places } = compare(doc(long), doc(`${long}끝.`));
  expect(places).toBe(1);
  expect(lines(compared)[0]?.endsWith("{+끝.+}")).toBe(true);
});

it.each([
  ["문단의 절반", (at: number) => at % 2 === 0],
  ["모든 문단", () => true],
])("%s을 고치고 앞에 장면을 넣어도 제 짝과 견준다", (_, isEdited) => {
  const long = Array.from({ length: 3200 }, (__, at) => `서윤은 ${at}번째 문을 열고 들어갔다.`);
  const scene = Array.from({ length: 100 }, (__, at) => `새로 쓴 ${at}째 장면의 이야기.`);
  const edited = long.map((line, at) => (isEdited(at) ? line.replace("서윤은", "지우는") : line));
  const { doc: compared, places } = compare(doc(...long), doc(...scene, ...edited));
  const removed =
    lines(compared)
      .join("")
      .match(/\[-.*?-\]/gu) ?? [];
  const count = long.filter((__, at) => isEdited(at)).length;
  expect(new Set(removed)).toEqual(new Set(["[-서윤은-]"]));
  expect({ removed: removed.length, places }).toEqual({ removed: count, places: count + 1 });
});
