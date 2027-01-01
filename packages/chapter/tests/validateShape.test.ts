import { assert, property } from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChapterErrorCode } from "../src/index.js";
import { ChapterError, parseChapter, validateShape } from "../src/index.js";
import { chapterDocs } from "../src/testing.js";

const doc = (...content: unknown[]) => ({ type: "doc", content });
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const text = (value: string, ...marks: unknown[]) => ({ type: "text", marks, text: value });
const image = (attrs: unknown, ...content: unknown[]) => ({ type: "image", attrs, content });
const footnote = (id: unknown) => ({ type: "footnote", attrs: { id } });
const footnoteBlock = (id: unknown, ...content: unknown[]) => ({
  type: "footnote_block",
  attrs: { id },
  content: content.length > 0 ? content : [paragraph()],
});
const link = (href: unknown) => ({ type: "link", attrs: { href } });
const item = (...content: unknown[]) => ({ type: "list_item", content });
/** `doc` 과 텍스트까지 세어 깊이가 `depth` 인 문서. */
const nested = (depth: number) => {
  let block: unknown = paragraph(text("가"));
  for (let level = 3; level < depth; level++) {
    block = { type: "blockquote", content: [block] };
  }
  return doc(block);
};

function failureOf(run: () => unknown): Pick<ChapterError, "code" | "path"> {
  try {
    run();
  } catch (error) {
    if (error instanceof ChapterError) {
      return { code: error.code, path: error.path };
    }
    throw error;
  }
  throw new Error("거절하지 않았다");
}

/** 생성 결과와 견줄 수 있게 빈 배열을 뺀다. */
const withoutEmpty = (value: unknown) =>
  JSON.parse(JSON.stringify(value), (_, child) =>
    Array.isArray(child) && child.length === 0 ? undefined : child,
  );

describe("받는 문서", () => {
  it("생성기가 만든 문서는 빈 배열만 빼고 그대로 돌려준다", async () => {
    await assert(
      property(chapterDocs(), (given) => {
        const read = validateShape(given);
        expect(JSON.parse(JSON.stringify(read))).toEqual(withoutEmpty(given));
        expect(JSON.stringify(parseChapter(JSON.stringify(read)))).toBe(JSON.stringify(read));
      }),
    );
  });

  it.each([
    ["빈 챕터", doc({ type: "paragraph" })],
    ["캡션 없는 이미지", doc(image({ src: "a1", alt: "" }))],
    ["마크가 든 캡션", doc(image({ src: "a1", alt: "성" }, text("성", { type: "bold" })))],
    [
      "인용과 목록이 든 각주",
      doc(
        paragraph(text("1", footnote("n1"))),
        footnoteBlock("n1", { type: "blockquote", content: [paragraph()] }),
      ),
    ],
    [
      "한 각주를 두 번 가리키는 참조",
      doc(
        paragraph(text("1", footnote("n1")), text("가"), text("1", footnote("n1"))),
        footnoteBlock("n1"),
      ),
    ],
    ["참조가 없는 각주 블록", doc(paragraph(), footnoteBlock("n1"))],
    [
      "0부터 세는 목록",
      doc({ type: "ordered_list", attrs: { start: 0 }, content: [item(paragraph())] }),
    ],
    [
      "가장 작은 목록 번호",
      doc({ type: "ordered_list", attrs: { start: -2_147_483_648 }, content: [item(paragraph())] }),
    ],
    ["대문자 스킴", doc(paragraph(text("가", link("HTTPS://example.com"))))],
    ["메일 주소", doc(paragraph(text("가", link("mailto:a@example.com"))))],
  ])("%s", (_, given) => {
    expect(JSON.parse(JSON.stringify(validateShape(given)))).toEqual(withoutEmpty(given));
  });

  it("정하지 않은 정렬은 null 이어도 뺀다", () => {
    const given = (attrs: object) =>
      doc({ type: "paragraph", attrs }, { type: "heading", attrs: { level: 1, ...attrs } });
    const none = doc({ type: "paragraph" }, { type: "heading", attrs: { level: 1 } });
    expect(JSON.stringify(validateShape(given({ align: null })))).toBe(JSON.stringify(none));
    expect(JSON.parse(JSON.stringify(validateShape(given({ align: "right" }))))).toEqual(
      given({ align: "right" }),
    );
  });

  it("속성이 없는 노드의 빈 attrs 는 뺀다", () => {
    const given = doc({ type: "paragraph", attrs: {} });
    expect(JSON.stringify(validateShape(given))).toBe(JSON.stringify(doc({ type: "paragraph" })));
  });
});

describe("스키마", () => {
  const rejected: [string, unknown, ChapterErrorCode, number[]][] = [
    ["배열", [], "invalid-node", []],
    ["null", null, "invalid-node", []],
    ["문자열", "doc", "invalid-node", []],
    ["타입이 없는 노드", doc({ content: [] }), "invalid-node", [0]],
    ["doc 이 아닌 뿌리", paragraph(), "invalid-content", []],
    ["빈 doc", doc(), "invalid-content", []],
    ["모르는 노드", doc(paragraph(), { type: "table" }), "unknown-node", [1]],
    ["Object 의 키를 이름으로 쓴 노드", doc({ type: "toString" }), "unknown-node", [0]],
    ["모르는 마크", doc(paragraph(text("가", { type: "code" }))), "unknown-mark", [0, 0]],
    ["모르는 노드 키", doc({ type: "paragraph", style: "x" }), "unknown-attribute", [0]],
    ["모르는 속성", doc({ type: "paragraph", attrs: { class: "x" } }), "unknown-attribute", [0]],
    [
      "모르는 마크 속성",
      doc(paragraph(text("가", { type: "bold", attrs: { x: 1 } }))),
      "unknown-attribute",
      [0, 0],
    ],
    ["배열이 아닌 content", { type: "doc", content: {} }, "invalid-node", []],
    ["객체가 아닌 attrs", doc({ type: "paragraph", attrs: null }), "invalid-attribute", [0]],
    [
      "마크가 붙은 문단",
      doc({ type: "paragraph", marks: [{ type: "bold" }] }),
      "invalid-node",
      [0],
    ],
    ["text 를 가진 문단", doc({ type: "paragraph", text: "가" }), "invalid-node", [0]],
    ["글자가 없는 텍스트", doc(paragraph({ type: "text" })), "invalid-node", [0, 0]],
    [
      "자식을 가진 텍스트",
      doc(paragraph({ type: "text", text: "가", content: [] })),
      "invalid-node",
      [0, 0],
    ],
    ["4단계 제목", doc({ type: "heading", attrs: { level: 4 } }), "invalid-attribute", [0]],
    [
      "글자로 적은 제목 단계",
      doc({ type: "heading", attrs: { level: "1" } }),
      "invalid-attribute",
      [0],
    ],
    ["단계가 없는 제목", doc({ type: "heading" }), "invalid-attribute", [0]],
    [
      "자식을 가진 장면 전환",
      doc({ type: "horizontal_rule", content: [text("가")] }),
      "invalid-content",
      [0],
    ],
    [
      "자식을 가진 줄바꿈",
      doc(paragraph({ type: "hard_break", content: [text("가")] })),
      "invalid-content",
      [0, 0],
    ],
    ["문단 안의 문단", doc(paragraph(paragraph())), "invalid-content", [0]],
    ["문단 안의 이미지", doc(paragraph(image({ src: "a1", alt: "" }))), "invalid-content", [0]],
    ["맨 밖의 텍스트", doc(text("가")), "invalid-content", []],
    ["빈 인용", doc({ type: "blockquote" }), "invalid-content", [0]],
    ["빈 목록", doc({ type: "bullet_list" }), "invalid-content", [0]],
    [
      "항목이 아닌 것이 든 목록",
      doc({ type: "bullet_list", content: [paragraph()] }),
      "invalid-content",
      [0],
    ],
    ["목록 밖의 항목", doc(item(paragraph())), "invalid-content", []],
    [
      "문단으로 시작하지 않는 항목",
      doc({ type: "bullet_list", content: [item({ type: "horizontal_rule" })] }),
      "invalid-content",
      [0, 0],
    ],
    [
      "소수로 시작하는 목록",
      doc({ type: "ordered_list", attrs: { start: 1.5 }, content: [item(paragraph())] }),
      "invalid-attribute",
      [0],
    ],
    [
      "32비트를 넘는 목록 번호",
      doc({ type: "ordered_list", attrs: { start: 2_147_483_648 }, content: [item(paragraph())] }),
      "invalid-attribute",
      [0],
    ],
    ["src 가 빈 이미지", doc(image({ src: "", alt: "" })), "invalid-attribute", [0]],
    ["alt 가 없는 이미지", doc(image({ src: "a1" })), "invalid-attribute", [0]],
    [
      "읽기가 빈 루비",
      doc(paragraph(text("漢", { type: "ruby", attrs: { reading: "" } }))),
      "invalid-attribute",
      [0, 0],
    ],
    [
      "같은 마크 두 번",
      doc(paragraph(text("가", { type: "bold" }, { type: "bold" }))),
      "conflicting-marks",
      [0, 0],
    ],
    [
      "링크이면서 각주",
      doc(paragraph(text("1", link("https://a.example"), footnote("n1"))), footnoteBlock("n1")),
      "conflicting-marks",
      [0, 0],
    ],
    [
      "모르는 정렬",
      doc({ type: "paragraph", attrs: { align: "start" } }),
      "invalid-attribute",
      [0],
    ],
    [
      "정렬한 인용",
      doc({ type: "blockquote", attrs: { align: "left" }, content: [paragraph()] }),
      "unknown-attribute",
      [0],
    ],
    [
      "위첨자이면서 아래첨자",
      doc(paragraph(text("2", { type: "superscript" }, { type: "subscript" }))),
      "conflicting-marks",
      [0, 0],
    ],
    [
      "위첨자가 붙은 각주 표시",
      doc(paragraph(text("1", { type: "superscript" }, footnote("n1"))), footnoteBlock("n1")),
      "conflicting-marks",
      [0, 0],
    ],
  ];

  it.each(rejected)("%s 는 거절한다", (_, given, code, path) => {
    expect(failureOf(() => validateShape(given))).toEqual({ code, path });
  });
});

describe("링크", () => {
  it.each([
    "httpſ://example.com",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " https://example.com",
    "\u0001javascript:alert(1)",
    "data:text/html,x",
    "//example.com",
    "chapter2.xhtml",
    "#n1",
    "",
  ])("%j 는 거절한다", (href) => {
    expect(failureOf(() => validateShape(doc(paragraph(text("가", link(href))))))).toEqual({
      code: "forbidden-link",
      path: [0, 0],
    });
  });

  it("줄바꿈에 붙은 링크도 본다", () => {
    const given = doc(paragraph({ type: "hard_break", marks: [link("javascript:alert(1)")] }));
    expect(failureOf(() => validateShape(given)).code).toBe("forbidden-link");
  });

  it("문자열이 아니면 거절한다", () => {
    expect(failureOf(() => validateShape(doc(paragraph(text("가", link(1)))))).code).toBe(
      "invalid-attribute",
    );
  });
});

describe("상한", () => {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  /** 직렬화하면 정확히 `size` 바이트다. 글자 수 상한에 닿지 않게 큰 값을 `alt` 에 둔다. */
  const ofBytes = (size: number) => {
    const rest = size - bytes(withoutEmpty(doc(image({ src: "a1", alt: "" }))));
    const alt = "가".repeat(Math.floor(rest / 3)) + "a".repeat(rest % 3);
    return withoutEmpty(doc(image({ src: "a1", alt })));
  };

  it("1 000 000바이트까지 받는다", () => {
    expect(bytes(validateShape(ofBytes(1_000_000)))).toBe(1_000_000);
    expect(bytes(parseChapter(JSON.stringify(ofBytes(1_000_000))))).toBe(1_000_000);
    for (const run of [
      () => validateShape(ofBytes(1_000_001)),
      () => parseChapter(JSON.stringify(ofBytes(1_000_001))),
    ]) {
      expect(failureOf(run)).toEqual({ code: "body-too-large", path: [] });
    }
  });

  it("깊이 32까지 받는다", () => {
    expect(() => validateShape(nested(32))).not.toThrow();
    const { code, path } = failureOf(() => validateShape(nested(33)));
    expect({ code, depth: path.length + 1 }).toEqual({ code: "too-deep", depth: 33 });
  });

  it("코드 포인트로 250 000자까지 받는다", () => {
    const split = (count: number) =>
      doc(paragraph(text("𠮷".repeat(125_000)), text("a".repeat(count))));
    expect(() => validateShape(split(125_000))).not.toThrow();
    expect(failureOf(() => validateShape(split(125_001)))).toEqual({
      code: "text-too-long",
      path: [],
    });
  });

  const fill = (open: string, close: string, inner = "") => {
    const count = Math.floor((1_000_000 - inner.length) / (open.length + close.length));
    return open.repeat(count) + inner + close.repeat(count);
  };

  it.each<[string, string, ChapterErrorCode]>([
    ["배열", fill("[", "]"), "invalid-node"],
    ["닫지 않은 배열", "[".repeat(1_000_000), "invalid-json"],
    ["타입 없는 객체", fill('{"content":[', "]}", "1"), "invalid-node"],
    ["인용", fill('{"type":"blockquote","content":[', "]}"), "too-deep"],
    [
      "버리는 키 안의 배열",
      `{"type":"doc","__proto__":${fill("[", "]").slice(20, -20)}}`,
      "invalid-content",
    ],
    [
      "속성 안의 배열",
      `{"type":"doc","attrs":{"x":${fill("[", "]").slice(20, -20)}}}`,
      "unknown-attribute",
    ],
  ])("1 MB 를 %s 로만 채워도 호출 스택을 넘기지 않고 거절한다", (_, json, code) => {
    expect(json.length).toBeGreaterThan(999_000);
    expect(failureOf(() => parseChapter(json)).code).toBe(code);
  });
});

describe("프로토타입 오염", () => {
  const snapshot = () =>
    JSON.stringify(
      Reflect.ownKeys(Object.prototype).map((key) => [
        String(key),
        typeof Object.getOwnPropertyDescriptor(Object.prototype, key)?.value,
      ]),
    );

  it.each<[string, ChapterErrorCode]>([
    ['{"attrs": {"__proto__": {"polluted": true}}}', "invalid-node"],
    ['{"content": [{"attrs": {"constructor": {"prototype": {"x": 1}}}}]}', "invalid-node"],
    ['[{"__proto__": [{"foo": 1}]}]', "invalid-node"],
    ['{"attrs": {"prototype": {"y": 2}}}', "invalid-node"],
  ])("%s 는 문서가 아니라 거절한다", (json, code) => {
    const before = snapshot();
    expect(failureOf(() => parseChapter(json)).code).toBe(code);
    expect(snapshot()).toBe(before);
  });

  it.each([
    '"__proto__": {"polluted": true}',
    '"constructor": {"prototype": {"polluted": true}}',
    '"__proto__": [{"polluted": true}]',
    '"prototype": {"polluted": true}',
    '"\\u005f_proto__": {"polluted": true}',
  ])("올바른 문서의 모든 곳에 %s 를 넣어도 그 키만 빠진다", (key) => {
    const planted = `{"type":"doc",${key},"attrs":{${key}},"content":[
      {"type":"heading",${key},"attrs":{${key},"level":1},"content":[
        {"type":"text",${key},"text":"가","marks":[
          {"type":"link",${key},"attrs":{${key},"href":"https://a.example"}}]}]}]}`;
    const before = snapshot();

    const read = parseChapter(planted);

    expect(JSON.stringify(read)).toBe(
      '{"type":"doc","content":[{"type":"heading","attrs":{"level":1},"content":[{"type":"text","marks":[{"type":"link","attrs":{"href":"https://a.example"}}],"text":"가"}]}]}',
    );
    expect(snapshot()).toBe(before);
    expect("polluted" in {}).toBe(false);
  });

  it("돌려준 객체는 Object.prototype 을 물려받지 않는다", () => {
    const objects: object[] = [];
    JSON.stringify(
      validateShape(doc(image({ src: "a1", alt: "" }, text("가", link("https://a.example"))))),
      (_, value) => {
        if (typeof value === "object" && !Array.isArray(value)) {
          objects.push(value);
        }
        return value;
      },
    );
    expect(objects).toHaveLength(6);
    expect(objects.map((value) => Object.getPrototypeOf(value))).toEqual(objects.map(() => null));
  });

  it("물려받은 값을 문서의 것으로 읽지 않는다", () => {
    const inherited = Object.create({ type: "doc", content: [paragraph()] });
    expect(failureOf(() => validateShape(inherited)).code).toBe("invalid-node");
  });
});

describe("유니코드", () => {
  it.each([
    ["본문", doc(paragraph(text("가\ud842")))],
    ["alt", doc(image({ src: "a1", alt: "\udfb7" }))],
    ["src", doc(image({ src: "\ud842", alt: "" }))],
    ["루비의 읽기", doc(paragraph(text("漢", { type: "ruby", attrs: { reading: "\ud842" } })))],
    ["링크", doc(paragraph(text("가", link("https://a.example/\ud842"))))],
  ])("%s 의 짝 없는 서로게이트는 거절한다", (_, given) => {
    expect(failureOf(() => validateShape(given)).code).toBe("lone-surrogate");
    expect(failureOf(() => parseChapter(JSON.stringify(given))).code).toBe("lone-surrogate");
  });

  it("키에 든 짝 없는 서로게이트는 모르는 키로 거절한다", () => {
    expect(failureOf(() => parseChapter(String.raw`{"type":"doc","\ud842":1}`)).code).toBe(
      "unknown-attribute",
    );
  });

  it("EPUB 에 적을 수 없는 제어 문자만 빼고, 글자가 남지 않은 텍스트는 없앤다", () => {
    const given = doc(paragraph(text("가\u000b나\t\u0000다\ufffe𠮷"), text("\u0008"), text("")));
    expect(JSON.parse(JSON.stringify(validateShape(given)))).toEqual(
      doc({ type: "paragraph", content: [{ type: "text", text: "가나\t다𠮷" }] }),
    );
  });
});

describe("줄바꿈", () => {
  it("붙은 마크를 뺀다", () => {
    const given = doc(
      paragraph(text("가"), { type: "hard_break", marks: [{ type: "bold" }, footnote("n1")] }),
    );
    expect(JSON.parse(JSON.stringify(validateShape(given)))).toEqual(
      withoutEmpty(doc(paragraph(text("가"), { type: "hard_break" }))),
    );
  });

  it("모르는 마크는 거절한다", () => {
    const given = doc(paragraph({ type: "hard_break", marks: [{ type: "code" }] }));
    expect(failureOf(() => validateShape(given)).code).toBe("unknown-mark");
  });
});

describe("각주", () => {
  it("사라지는 빈 텍스트의 참조는 세지 않는다", () => {
    const given = doc(paragraph(text("\u0001", footnote("n1"))));
    expect(JSON.stringify(validateShape(given))).toBe(JSON.stringify(doc({ type: "paragraph" })));
  });

  it("블록이 없는 참조는 그 자리를 알리며 거절한다", () => {
    const given = doc(
      paragraph(text("1", footnote("n1"))),
      paragraph(text("가"), text("2", footnote("n2"))),
      footnoteBlock("n1"),
    );
    expect(failureOf(() => validateShape(given))).toEqual({
      code: "footnote-not-found",
      path: [1, 1],
    });
  });

  it("각주 안과 캡션의 참조도 본다", () => {
    const orphan = text("1", footnote("n2"));
    for (const given of [
      doc(paragraph(), footnoteBlock("n1", paragraph(orphan))),
      doc(image({ src: "a1", alt: "" }, orphan)),
    ]) {
      expect(failureOf(() => validateShape(given)).code).toBe("footnote-not-found");
    }
  });

  it("같은 id 의 블록이 둘이면 거절한다", () => {
    const given = doc(paragraph(), footnoteBlock("n1"), footnoteBlock("n1"));
    expect(failureOf(() => validateShape(given))).toEqual({
      code: "duplicate-footnote",
      path: [2],
    });
  });

  it("각주 블록은 맨 밖의 끝에만 온다", () => {
    for (const given of [
      doc(footnoteBlock("n1")),
      doc(paragraph(), footnoteBlock("n1"), paragraph()),
      doc({ type: "blockquote", content: [paragraph(), footnoteBlock("n1")] }),
      doc(paragraph(), footnoteBlock("n1", paragraph(), footnoteBlock("n2"))),
    ]) {
      expect(failureOf(() => validateShape(given)).code).toBe("invalid-content");
    }
  });

  it.each(["", "1", "각주", "a b", "a".repeat(65), 1, undefined])(
    "XHTML 의 id 로 쓸 수 없는 %j 는 거절한다",
    (id) => {
      expect(failureOf(() => validateShape(doc(paragraph(), footnoteBlock(id)))).code).toBe(
        "invalid-attribute",
      );
    },
  );
});

describe("오류", () => {
  it.each([
    ["깨진 JSON", '{"type":"doc","비밀 원고'],
    ["모르는 노드", '{"type":"비밀 원고"}'],
    ["모르는 키", '{"type":"doc","비밀 원고":1}'],
    ["나쁜 링크", JSON.stringify(doc(paragraph(text("비밀 원고", link("비밀 원고")))))],
  ])("%s 의 오류에 원고가 없다", (_, json) => {
    let caught: unknown;
    try {
      parseChapter(json);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ChapterError);
    const { message, stack, cause, ...rest } = caught as ChapterError;
    expect(cause).toBeUndefined();
    expect(`${message}${stack}${JSON.stringify(rest)}`).not.toContain("원고");
  });
});
