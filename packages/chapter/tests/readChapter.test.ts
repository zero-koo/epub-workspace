import { XmlError } from "@epub/xml";
import { describe, expect, it } from "vitest";
import { ChapterError, readChapter } from "../src/index.js";
import { BREAK, FILE, page, paragraph, plain, read, ruby, text } from "./xhtml.js";

const contentOf = (body: string) => read(body).content;
const codesOf = (body: string) => read(body).warnings.map(({ code }) => code);
const footnote = (id: string) => ({ type: "footnote", attrs: { id } });
const image = (src: string, alt = "", ...content: unknown[]) => ({
  type: "image",
  attrs: { alt, src },
  ...(content.length > 0 ? { content } : {}),
});

describe("실제 책의 문단", () => {
  it("감싸는 요소와 들여쓰기는 문단이 되지 않는다", () => {
    const { content, warnings } = read(`
      <section class="chapter">
        <div class="wrap">
          <p class="indent">첫  째
            줄</p>
          <div class="para"><span class="s1">둘<b>째</b></span> <i>줄</i></div>
        </div>
      </section>`);
    expect(content).toStrictEqual([
      paragraph(text("첫 째 줄")),
      paragraph(
        text("둘"),
        text("째", { type: "bold" }),
        text(" "),
        text("줄", { type: "italic" }),
      ),
    ]);
    expect(warnings).toStrictEqual([]);
  });

  it("문단 없이 줄바꿈으로 나눈 글은 줄바꿈을 지킨다", () => {
    expect(contentOf("<div>가<br/> 나 <br/><br/>다</div>")).toStrictEqual([
      paragraph(text("가"), BREAK, text("나"), BREAK, BREAK, text("다")),
    ]);
  });

  it.each(["<p/>", "<p> </p>", "<p><br/></p>", "<p><span/></p>"])(
    "빈 문단은 한 줄이다: %s",
    (body) => {
      expect(contentOf(`<p>가</p>${body}<p>나</p>`)).toStrictEqual([
        paragraph(text("가")),
        paragraph(),
        paragraph(text("나")),
      ]);
    },
  );

  it("문단 사이의 줄바꿈은 빈 문단이고, 줄바꿈 없는 공백은 글자다", () => {
    expect(contentOf("<p>가</p><br/><p>&nbsp;</p>")).toStrictEqual([
      paragraph(text("가")),
      paragraph(),
      paragraph(text("\u00a0")),
    ]);
  });

  it("`xmlns` 를 빠뜨린 책과 본문이 빈 책도 읽는다", () => {
    expect(readChapter("<html><body><p>가</p></body></html>", FILE).doc.content).toHaveLength(1);
    expect(contentOf("")).toStrictEqual([paragraph()]);
  });

  it("인라인 스타일로 적은 서식을 읽고, 안쪽에서 끈 서식은 끈다", () => {
    expect(
      contentOf(
        '<p style="font-weight: 700">가<span style="font-weight:normal; FONT-STYLE: italic !important">나</span></p>',
      ),
    ).toStrictEqual([paragraph(text("가", { type: "bold" }), text("나", { type: "italic" }))]);
  });

  it("인라인 스타일이 요소의 서식을 이기고, 물려받는 값은 바꾸지 않는다", () => {
    expect(
      contentOf(
        '<p><b style="font-weight: normal">가</b><b style="font-weight: inherit">나</b><i style="font-style: normal">다</i></p>',
      ),
    ).toStrictEqual([paragraph(text("가"), text("나", { type: "bold" }), text("다"))]);
  });
});

describe("제목", () => {
  it("`<title>` 의 글을 준다", () => {
    expect(read("<p/>", "<title> 1화\n 시작 </title>").title).toBe("1화 시작");
    expect(read("<p/>", "<title/>").title).toBeUndefined();
  });

  it("`writeChapter` 가 빈 제목 대신 적은 `-` 만 빈 제목이다", () => {
    expect(read("<p/>", '<title data-untitled="">-</title>').title).toBe("");
    expect(read("<p/>", "<title>-</title>").title).toBe("-");
  });

  it("본문에 든 `<title>` 은 제목이 아니라 글이다", () => {
    expect(read("<title>가</title>")).toMatchObject({
      title: "1화",
      content: [paragraph(text("가"))],
    });
  });

  it("제목 앞뒤의 글은 제목이 되지 않는다", () => {
    expect(contentOf("<div>앞<h1>제목</h1>뒤</div>")).toStrictEqual([
      paragraph(text("앞")),
      { type: "heading", attrs: { level: 1 }, content: [text("제목")] },
      paragraph(text("뒤")),
    ]);
  });

  it("4 단계보다 깊은 제목은 3 단계가 되고 경고한다", () => {
    const { content, warnings } = read("<h1>가</h1><h5>나</h5>");
    expect(content).toStrictEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("가")] },
      { type: "heading", attrs: { level: 3 }, content: [text("나")] },
    ]);
    expect(warnings).toStrictEqual([{ code: "structure-lowered", path: [1], count: 1 }]);
  });
});

describe("목록", () => {
  it("항목은 언제나 문단으로 시작한다", () => {
    expect(
      contentOf('<ol start="2"><li>가</li> <li><ul><li><p>나</p></li></ul></li><li/></ol>'),
    ).toStrictEqual([
      {
        type: "ordered_list",
        attrs: { start: 2 },
        content: [
          { type: "list_item", content: [paragraph(text("가"))] },
          {
            type: "list_item",
            content: [
              paragraph(),
              {
                type: "bullet_list",
                content: [{ type: "list_item", content: [paragraph(text("나"))] }],
              },
            ],
          },
          { type: "list_item", content: [paragraph()] },
        ],
      },
    ]);
  });

  it("항목 밖에 놓인 목록은 앞 항목에 붙인다", () => {
    expect(contentOf("<ul><li>가</li><ul><li>나</li></ul></ul>")).toStrictEqual([
      {
        type: "bullet_list",
        content: [
          {
            type: "list_item",
            content: [
              paragraph(text("가")),
              {
                type: "bullet_list",
                content: [{ type: "list_item", content: [paragraph(text("나"))] }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it.each(["x", "99999999999", "1.5"])("읽을 수 없는 start 는 1 이다: %s", (start) => {
    expect(contentOf(`<ol start="${start}"><li>가</li></ol>`)).toMatchObject([
      { attrs: { start: 1 } },
    ]);
  });
});

describe("이미지", () => {
  it("`src` 를 그대로 넘긴다", () => {
    expect(contentOf('<figure><img src="../a%20b.png" alt="그림"/></figure>')).toStrictEqual([
      image("../a%20b.png", "그림"),
    ]);
  });

  it("문단 속의 이미지는 문단을 나누고 경고한다", () => {
    const { content, warnings } = read('<p>가<img src="a.png"/>나</p>');
    expect(content).toStrictEqual([paragraph(text("가")), image("a.png"), paragraph(text("나"))]);
    expect(warnings).toStrictEqual([{ code: "structure-lowered", path: [0], count: 1 }]);
  });

  it("이미지만 든 문단은 이미지가 된다", () => {
    expect(read('<p> <img src="a.png"/> </p>')).toMatchObject({
      content: [image("a.png")],
      warnings: [],
    });
  });

  it("캡션의 문단은 줄바꿈으로 잇는다", () => {
    const { content, warnings } = read(
      '<figure><figcaption><p>가</p><p>나<mark>2</mark></p></figcaption><div><img src="a.png"/></div></figure>',
    );
    expect(content).toStrictEqual([image("a.png", "", text("가"), BREAK, text("나2"))]);
    // 캡션의 문단은 없어지므로 경고의 자리는 이미지다.
    expect(warnings).toStrictEqual([{ code: "formatting-removed", path: [0], count: 1 }]);
  });

  it("이미지가 여럿인 figure 는 차례로 놓는다", () => {
    expect(
      contentOf('<figure><img src="a.png"/><img src="b.png"/><figcaption>가</figcaption></figure>'),
    ).toStrictEqual([image("a.png"), image("b.png"), paragraph(text("가"))]);
  });

  it("SVG 로 감싼 표지에서 이미지를 꺼낸다", () => {
    expect(
      read(
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><title>x</title><image xlink:href="cover.jpg"/></svg>',
      ),
    ).toMatchObject({ content: [image("cover.jpg")], warnings: [] });
  });
});

describe("루비", () => {
  it.each([
    ["<ruby>漢字<rt>한자</rt></ruby>", [text("漢字", ruby("한자"))]],
    ["<ruby>\n漢字\n<rp>(</rp><rt> 한자 </rt><rp>)</rp>\n</ruby>", [text("漢字", ruby("한자"))]],
    ["<ruby>漢<rt>한</rt>字<rt>자</rt></ruby>", [text("漢", ruby("한")), text("字", ruby("자"))]],
    [
      "<ruby><rb>漢</rb> <rb>字</rb><rt>한</rt><rt>자</rt></ruby>",
      [text("漢", ruby("한")), text("字", ruby("자"))],
    ],
    [
      "<ruby><rbc><rb>漢</rb><rb>字</rb></rbc><rtc><rt>한</rt><rt>자</rt></rtc></ruby>",
      [text("漢", ruby("한")), text("字", ruby("자"))],
    ],
    ["<ruby>漢<br/>字<rt>한자</rt></ruby>", [text("漢字", ruby("한자"))]],
    [
      "<ruby><b>漢</b>字<rt>한자</rt></ruby>",
      [text("漢", { type: "bold" }, ruby("한자")), text("字", ruby("한자"))],
    ],
    ["가 <ruby>漢<rt>한</rt></ruby> 나", [text("가 "), text("漢", ruby("한")), text(" 나")]],
  ])("%s", (body, content) => {
    expect(contentOf(`<p>${body}</p>`)).toStrictEqual([paragraph(...content)]);
  });

  it("빈 루비가 앞뒤의 글자를 가르지 않는다", () => {
    expect(
      contentOf('<p style="white-space: pre-wrap">가<ruby style="font-style: italic"/>나</p>'),
    ).toStrictEqual([paragraph(text("가나"))]);
  });

  it("읽기 안의 루비는 글자 뒤에 읽기를 한 번 적는다", () => {
    const inner = "<ruby><b>가</b>나<rt>다</rt></ruby>";
    expect(
      contentOf(
        `<p><ruby>漢<rt>${inner}라</rt></ruby><ruby>字<rtc><p>${inner}</p></rtc></ruby></p>`,
      ),
    ).toStrictEqual([paragraph(text("漢", ruby("가나다라")), text("字", ruby("가나다")))]);
  });

  it("읽기가 같은 루비가 맞붙으면 글자와 읽기를 함께 잇는다", () => {
    const each = "<ruby>各<rt>각</rt></ruby>";
    expect(contentOf(`<p>${each}${each}</p>`)).toStrictEqual([
      paragraph(text("各各", ruby("각각"))),
    ]);
    expect(contentOf(`<p>${each}<br/>${each}</p>`)).toStrictEqual([
      paragraph(text("各", ruby("각")), BREAK, text("各", ruby("각"))),
    ]);
  });

  it("짝이 없는 글자와 읽기를 잃지 않는다", () => {
    expect(
      contentOf("<p><ruby><rt>한</rt></ruby><ruby>漢<rt/></ruby><ruby><rb/><rt>자</rt></ruby></p>"),
    ).toStrictEqual([paragraph(text("한漢자"))]);
  });

  it.each([
    '<ruby style="white-space: pre-wrap"><div> </div><rtc>한</rtc></ruby>',
    '<div><ruby style="white-space: pre-wrap"> <rt>한</rt></ruby></div>',
  ])("지키는 공백에만 붙은 읽기를 잃지 않는다: %s", (body) => {
    expect(contentOf(body)).toStrictEqual([paragraph(text(" ", ruby("한")))]);
  });
});

describe("루비의 읽기도 본문과 같은 규칙으로 읽는다", () => {
  it.each([
    ["한<script>steal()</script>", "한", "script-removed"],
    ['<img src="a.png" alt="한"/>', "한", "image-removed"],
    ['한<a href="https://e.com">1</a>', "한1", "link-removed"],
    ['한<a href="#n1">1</a>', "한1", "link-removed"],
  ])("%s", (rt, reading, code) => {
    const { content, warnings } = read(
      `<p>앞</p><p><ruby>漢<rt>${rt}</rt></ruby></p><aside epub:type="footnote" id="n1">풀이</aside>`,
    );
    expect(content[1]).toStrictEqual(paragraph(text("漢", ruby(reading))));
    expect(warnings).toStrictEqual([{ code, path: [1], count: 1 }]);
  });
});

describe("각주", () => {
  it("본문 속의 각주를 문서 끝으로 모은다", () => {
    const { content, warnings } = read(
      `<p>가<sup><a epub:type="noteref" href="ch1.xhtml#n1">1</a></sup></p>
       <aside epub:type="footnote" id="n1"><p>풀이</p></aside><p>나</p>`,
    );
    expect(content).toStrictEqual([
      paragraph(text("가"), text("1", footnote("n1"))),
      paragraph(text("나")),
      { type: "footnote_block", attrs: { id: "n1" }, content: [paragraph(text("풀이"))] },
    ]);
    expect(warnings).toStrictEqual([]);
  });

  it("목록으로 적은 미주를 읽는다", () => {
    expect(
      contentOf(
        `<p><a href="#n1">*</a></p><section role="doc-endnotes"><ol><li role="doc-endnote" id="n1">풀이</li></ol></section>`,
      ),
    ).toStrictEqual([
      paragraph(text("*", footnote("n1"))),
      { type: "footnote_block", attrs: { id: "n1" }, content: [paragraph(text("풀이"))] },
    ]);
  });

  it("쓸 수 없거나 겹치는 id 는 바꾸고 참조도 따라간다", () => {
    const { content } = read(
      `<p><a href="#1">가</a><a href="#%EA%B0%81%EC%A3%BC">나</a><a href="#in">다</a></p>
       <aside epub:type="footnote" id="1">하나</aside>
       <aside epub:type="footnote" id="각주">둘</aside>
       <aside epub:type="footnote"><p id="in">셋</p></aside>
       <aside epub:type="footnote" id="fn1">넷</aside>
       <aside epub:type="footnote" id="fn1"/>`,
    );
    expect(content).toStrictEqual([
      paragraph(
        text("가", footnote("fn2")),
        text("나", footnote("fn3")),
        text("다", footnote("in")),
      ),
      { type: "footnote_block", attrs: { id: "fn2" }, content: [paragraph(text("하나"))] },
      { type: "footnote_block", attrs: { id: "fn3" }, content: [paragraph(text("둘"))] },
      { type: "footnote_block", attrs: { id: "in" }, content: [paragraph(text("셋"))] },
      { type: "footnote_block", attrs: { id: "fn1" }, content: [paragraph(text("넷"))] },
      { type: "footnote_block", attrs: { id: "fn4" }, content: [paragraph()] },
    ]);
  });

  it("이 챕터에 없는 각주를 가리키면 글자만 남긴다", () => {
    expect(read('<p>가<a epub:type="noteref" href="notes.xhtml#n1">1</a></p>')).toMatchObject({
      content: [paragraph(text("가1"))],
      warnings: [{ code: "footnote-removed", path: [0], count: 1 }],
    });
  });

  it("다른 파일의 각주는 id 가 같아도 이 파일의 것이 아니다", () => {
    const { content, warnings } = read(
      `<p><a epub:type="noteref" href="ch2.xhtml#n1">1</a><a href="../text/ch1.xhtml#n1">2</a></p>
       <aside epub:type="footnote" id="n1">풀이</aside>`,
    );
    expect(content[0]).toStrictEqual(paragraph(text("1"), text("2", footnote("n1"))));
    expect(warnings).toStrictEqual([{ code: "footnote-removed", path: [0], count: 1 }]);
  });

  it("`<rt>` 속에 있는 각주도 잃지 않는다", () => {
    expect(
      contentOf(
        '<p><a href="#n1">*</a><ruby>漢<rt>한<span epub:type="footnote" id="n1">풀이</span></rt></ruby></p>',
      )[1],
    ).toStrictEqual({
      type: "footnote_block",
      attrs: { id: "n1" },
      content: [paragraph(text("풀이"))],
    });
  });

  it("그림으로 된 참조 표시는 대체 텍스트가 된다", () => {
    expect(
      contentOf(
        `<p>가<a href="#n1"><img src="note.png"/></a>나</p><aside epub:type="footnote" id="n1">풀이</aside>`,
      )[0],
    ).toStrictEqual(paragraph(text("가"), text("*", footnote("n1")), text("나")));
  });
});

describe("링크", () => {
  it("책 밖의 링크만 남기고 책 안의 링크는 글자만 남긴다", () => {
    const { content, warnings } = read(
      '<p><a href=" https://e.com ">가</a><a href="ch2.xhtml">나</a><a id="x">다</a></p>',
    );
    expect(content).toStrictEqual([
      paragraph(text("가", { type: "link", attrs: { href: "https://e.com" } }), text("나다")),
    ]);
    expect(warnings).toStrictEqual([{ code: "link-removed", path: [0], count: 1 }]);
  });
});

it("링크와 각주가 겹치면 안쪽 것만 남는다", () => {
  expect(
    contentOf(
      '<p><a href="https://e.com">가<a href="#n1">1</a></a></p><aside epub:type="footnote" id="n1"/>',
    )[0],
  ).toStrictEqual(
    paragraph(
      text("가", { type: "link", attrs: { href: "https://e.com" } }),
      text("1", footnote("n1")),
    ),
  );
});

const aligned = (align: string, ...content: unknown[]) => ({
  type: "paragraph",
  attrs: { align },
  content,
});

describe("정렬", () => {
  it.each([
    ['<p style="text-align: center">가</p>', "center"],
    ['<p style="color: red; TEXT-ALIGN: Justify !important">가</p>', "justify"],
    ['<p style="text-align: end">가</p>', "right"],
    ['<p align="right">가</p>', "right"],
    ['<div align="left">가</div>', "left"],
    ["<center>가</center>", "center"],
    ['<div style="text-align: center"><div><p>가</p></div></div>', "center"],
    ['<p class="x align-justify">가</p>', "justify"],
    ['<p align="left" class="align-right" style="text-align: center">가</p>', "center"],
  ])("%s", (body, align) => {
    const { content, warnings } = read(body);
    expect(content).toStrictEqual([aligned(align, text("가"))]);
    expect(warnings).toStrictEqual([]);
  });

  it.each([
    '<p style="text-align: middle">가</p>',
    '<div align="center"><p style="text-align: start">가</p></div>',
    '<p><span style="text-align: center">가</span></p>',
    '<table align="center"><tr><td>가</td></tr></table>',
  ])("정하지 않은 것으로 읽는다: %s", (body) => {
    expect(contentOf(body)).toStrictEqual([paragraph(text("가"))]);
  });

  it("제목, 인용, 목록 안에도 걸리고 각주에는 따라가지 않는다", () => {
    expect(
      contentOf(
        `<div style="text-align: center"><h2>가</h2><blockquote><p>나</p></blockquote>
         <ul><li>다<a href="#n1">1</a></li></ul><aside epub:type="footnote" id="n1">라</aside></div><p>마</p>`,
      ),
    ).toStrictEqual([
      { type: "heading", attrs: { align: "center", level: 2 }, content: [text("가")] },
      { type: "blockquote", content: [aligned("center", text("나"))] },
      {
        type: "bullet_list",
        content: [
          {
            type: "list_item",
            content: [aligned("center", text("다"), text("1", footnote("n1")))],
          },
        ],
      },
      paragraph(text("마")),
      { type: "footnote_block", attrs: { id: "n1" }, content: [paragraph(text("라"))] },
    ]);
  });

  it("스타일시트의 선언은 속성보다 세고 style 보다 약하다", () => {
    const { doc } = readChapter(
      page('<p align="left">가</p><p style="text-align: right">나</p><p>다<i>2</i></p>'),
      {
        ...FILE,
        styleOf: ({ name }) => (name === "i" ? "vertical-align: sub" : "text-align: center"),
      },
    );
    expect(plain(doc).content).toStrictEqual([
      aligned("center", text("가")),
      aligned("right", text("나")),
      aligned("center", text("다"), text("2", { type: "italic" }, { type: "subscript" })),
    ]);
  });
});

describe("첨자", () => {
  const Sup = { type: "superscript" };
  const Sub = { type: "subscript" };

  it.each([
    ["x<sup>2</sup>", [text("x"), text("2", Sup)]],
    ["H<sub>2</sub>O", [text("H"), text("2", Sub), text("O")]],
    ['x<span style="vertical-align: super">2</span>', [text("x"), text("2", Sup)]],
    ['<div style="vertical-align: super">x</div>', [text("x")]],
    ["<sup>가<sub>나</sub></sup>", [text("가", Sup), text("나", Sub)]],
    [
      '<sup><a href="https://e.com">가</a></sup>',
      [text("가", { type: "link", attrs: { href: "https://e.com" } }, Sup)],
    ],
    [
      "<ruby>漢<sup>字</sup><rt>한자</rt></ruby>",
      [text("漢", ruby("한자")), text("字", ruby("한자"), Sup)],
    ],
  ])("%s", (body, content) => {
    const { content: blocks, warnings } = read(`<p>${body}</p>`);
    expect(blocks).toStrictEqual([paragraph(...content)]);
    expect(warnings).toStrictEqual([]);
  });

  it.each([
    '<sup><a href="#n1">1</a></sup>',
    '<a href="#n1"><sup>1</sup></a>',
    '<span style="vertical-align: super"><b/><a href="#n1">1</a></span>',
    '<sup><a href="#n1" style="vertical-align: super">1</a></sup>',
  ])("각주의 참조 표시에는 남지 않는다: %s", (reference) => {
    const { content, warnings } = read(
      `<p>${reference}</p><aside epub:type="footnote" id="n1">풀이</aside>`,
    );
    expect(content[0]).toStrictEqual(paragraph(text("1", footnote("n1"))));
    expect(warnings).toStrictEqual([]);
  });

  it("참조 표시를 감싼 괄호에만 남지 않는다", () => {
    expect(
      contentOf(
        '<p><sup>[<a href="#n1">1</a>]</sup></p><aside epub:type="footnote" id="n1">풀이</aside>',
      )[0],
    ).toStrictEqual(paragraph(text("["), text("1", footnote("n1")), text("]")));
  });
});

describe("스키마 밖의 마크업", () => {
  it.each([
    ["<table><caption>제목</caption><tr><td>가</td><td>나</td></tr></table>", "table-lowered", 3],
    ["<dl><dt>가</dt><dd>나</dd></dl>", "structure-lowered", 2],
    ["<widget>가</widget>", "structure-lowered", 1],
    ["<p>x<mark>2</mark></p>", "formatting-removed", 1],
    ["<video src='a.mp4'><p>볼 수 없음</p></video>", "media-removed", 1],
    ["<math xmlns='http://www.w3.org/1998/Math/MathML'><mi>x</mi></math>", "drawing-removed", 1],
    ["<svg xmlns='http://www.w3.org/2000/svg'><text>가</text></svg>", "drawing-removed", 1],
  ])("%s", (body, code, paragraphs) => {
    const { content, warnings } = read(`<p>앞</p>${body}`);
    expect(content).toHaveLength(paragraphs + 1);
    expect(warnings).toStrictEqual([{ code, path: [1], count: 1 }]);
  });

  it("경고는 코드마다 하나이고 처음 나온 자리와 횟수를 준다", () => {
    const items = "<li><p>가<a href='ch2.xhtml'>나</a></p></li>".repeat(3000);
    expect(read(`<p>앞</p><ul>${items}</ul>`).warnings).toStrictEqual([
      { code: "link-removed", path: [1, 0, 0], count: 3000 },
    ]);
  });

  it.each([
    ["가<table><tr><td>나</td></tr></table>", "table-lowered", [1]],
    ['가<p onclick="steal()">나</p>', "script-removed", [1]],
    ['<p>가<a href="https://e.com"><img src="a.png"/></a></p>', "link-removed", [1]],
    [
      '<p>x<mark>2</mark></p><aside epub:type="footnote" id="n1">나</aside><p>다</p>',
      "formatting-removed",
      [0],
    ],
    ['<p>가</p><figure onclick="steal()"><p>나</p><p>다</p></figure>', "script-removed", [1]],
    [
      '<p>가</p><figure><img src="a.png"/><figcaption>x<mark>2</mark></figcaption></figure>',
      "formatting-removed",
      [1],
    ],
    ["<p>가</p><script/>", "script-removed", [0]],
    ["<script/>", "script-removed", [0]],
  ])("경고의 자리는 그 일이 일어난 블록이다: %s", (body, code, path) => {
    expect(read(body).warnings).toContainEqual({ code, path, count: 1 });
  });

  it("맞붙은 폼의 글을 한 문단으로 잇지 않는다", () => {
    expect(contentOf("<form>가</form><form>나</form>")).toStrictEqual([
      paragraph(text("가")),
      paragraph(text("나")),
    ]);
  });

  it("`<pre>` 는 줄과 공백을 지킨다", () => {
    expect(contentOf("<pre>가\n  나</pre>")).toStrictEqual([paragraph(text("가\n  나"))]);
  });
});

describe("위험한 것", () => {
  it("스크립트와 이벤트 속성을 뺀다", () => {
    const { content, warnings } = read(
      '<p onclick="steal()">가<script>steal()</script></p>',
      "<title>가</title><script>steal()</script>",
    );
    expect(content).toStrictEqual([paragraph(text("가"))]);
    expect(warnings).toStrictEqual([{ code: "script-removed", path: [0], count: 3 }]);
  });

  it.each([
    "javascript:steal()",
    "java\tscript:steal()",
    " JavaScript:steal()",
    "data:text/html,x",
  ])("링크로 남기지 않는다: %s", (href) => {
    expect(read(`<p><a href="${href}">가</a></p>`)).toMatchObject({
      content: [paragraph(text("가"))],
      warnings: [{ code: "link-removed" }],
    });
  });

  it.each([
    "https://evil.example/a.png",
    "//evil.example/a.png",
    "/\\evil.example/a.png",
    "ht\ntps://evil.example/a.png",
    "data:image/png;base64,AAAA",
    "",
  ])("책 밖의 이미지는 대체 텍스트만 남긴다: %s", (src) => {
    expect(read(`<p>가<img src="${src}" alt="나"/></p>`)).toMatchObject({
      content: [paragraph(text("가나"))],
      warnings: [{ code: "image-removed", path: [0], count: 1 }],
    });
  });
});

describe("실패", () => {
  const errorOf = (body: string) => {
    try {
      read(body);
    } catch (error) {
      return error;
    }
    return "오류 없음";
  };

  it("깨진 XML 은 XmlError 다", () => {
    expect(errorOf("<p>")).toBeInstanceOf(XmlError);
  });

  it.each([
    ["too-deep", `${"<blockquote>".repeat(40)}가${"</blockquote>".repeat(40)}`],
    ["text-too-long", `<p>${"a".repeat(250_001)}</p>`],
    ["body-too-large", "<p>a</p>".repeat(20_000)],
    [
      "body-too-large",
      `<p><a href="https://e.com/${"a".repeat(100_000)}">${"가<b>나</b>".repeat(3000)}</a></p>`,
    ],
    [
      "body-too-large",
      `<p><ruby>${"가<b>나</b>".repeat(3000)}<rt>${"a".repeat(100_000)}</rt></ruby></p>`,
    ],
    [
      "body-too-large",
      `${"<ruby><p>가</p><p>나</p><rt>".repeat(60)}다${"</rt></ruby>".repeat(60)}`,
    ],
    ["body-too-large", `<figure>${"<p/>".repeat(130_000)}</figure>`],
    ["body-too-large", `<ul><li/><div>${"<p/>".repeat(130_000)}</div></ul>`],
    [
      "body-too-large",
      `<figure><img src="a.png"/><figcaption>${"a<br/>".repeat(130_000)}</figcaption></figure>`,
    ],
  ])("상한을 넘으면 ChapterError 다: %s", (code, body) => {
    const error = errorOf(body);
    expect(error).toBeInstanceOf(ChapterError);
    expect(error).toMatchObject({ code });
  });
});

it.each([
  ["긴 스타일", `<p style="color:${" ".repeat(400_000)}x">가</p>`],
  ["겹친 위 첨자", `<p>${"<sup>".repeat(240)}${"가<br/>".repeat(5000)}${"</sup>".repeat(240)}</p>`],
  [
    "겹친 위 첨자 안의 많은 각주 표시",
    `<p>${"<sup>".repeat(240)}${"<b/>".repeat(20_000)}<a href="#n">1</a>${"</sup>".repeat(240)}</p><aside epub:type="footnote" id="n"/>`,
  ],
])("적대적인 입력도 길이에 비례하는 시간에 읽는다: %s", (_, body) => {
  const start = performance.now();
  read(body);
  expect(performance.now() - start).toBeLessThan(2000);
});

it("작가의 글자를 NFC 로 바꾸지 않는다", () => {
  const nfd = "한글".normalize("NFD");
  expect(contentOf(`<p>${nfd}</p>`)).toStrictEqual([paragraph(text(nfd))]);
});

it("경고할 것이 없으면 경고가 없다", () => {
  expect(codesOf('<div class="a"><p>가<small>나</small></p><hr/></div>')).toStrictEqual([]);
  expect(readChapter(page("<p>가</p>"), FILE).warnings).toStrictEqual([]);
});

it("imageSrc 로 주소를 바꾸고, 책에 없는 이미지는 대체 텍스트로 남기며 알린다", () => {
  const { doc, warnings } = readChapter(
    page('<p>가</p><img src="a.png" alt="그림"/><p><img src="none.png" alt="없음"/></p>'),
    { ...FILE, imageSrc: (address) => (address === "a.png" ? "OEBPS/a.png" : undefined) },
  );
  expect(doc.content).toEqual([
    paragraph(text("가")),
    { type: "image", attrs: { src: "OEBPS/a.png", alt: "그림" } },
    paragraph(text("없음")),
  ]);
  expect(warnings).toStrictEqual([{ code: "image-removed", path: [2], count: 1 }]);
});
