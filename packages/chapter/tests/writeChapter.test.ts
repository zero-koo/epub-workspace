import { describe, expect, it } from "vitest";
import { type Block, type ChapterDoc, readChapter, writeChapter } from "../src/index.js";
import { FILE, PAGE, plain } from "./xhtml.js";

const doc = (...content: ChapterDoc["content"]): ChapterDoc => ({ type: "doc", content });
const bodyOf = (xhtml: string) => /<body>(?<body>.*)<\/body>/su.exec(xhtml)?.groups?.body;
const write = (...content: ChapterDoc["content"]) => bodyOf(writeChapter(doc(...content), PAGE));

const line = (...content: NonNullable<(Block & { type: "paragraph" })["content"]>) =>
  ({ type: "paragraph", content }) as const;

describe("페이지", () => {
  it("제목, 언어, 스타일시트를 부르는 쪽에서 받아 적는다", () => {
    expect(
      writeChapter(doc(line({ type: "text", text: "본문" })), {
        ...PAGE,
        title: " <1화> & 시작\u000b ",
        stylesheets: ["../styles/book.css"],
      }),
    ).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ko" xml:lang="ko"><head><title>&lt;1화&gt; &amp; 시작</title><link rel="stylesheet" type="text/css" href="../styles/book.css"/></head><body><p>본문</p></body></html>`,
    );
  });

  it("제목이 비어 있어도 `<title>` 을 비우지 않는다", () => {
    expect(writeChapter(doc(line()), { ...PAGE, title: " \n" })).toContain(
      '<title data-untitled="">-</title>',
    );
  });
});

describe("노드", () => {
  it("블록을 XHTML 요소로 쓴다", () => {
    expect(
      write(
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "제목" }] },
        { type: "horizontal_rule" },
        { type: "blockquote", content: [line({ type: "text", text: "인용" })] },
        {
          type: "ordered_list",
          attrs: { start: 3 },
          content: [{ type: "list_item", content: [line({ type: "text", text: "셋" })] }],
        },
        {
          type: "bullet_list",
          content: [{ type: "list_item", content: [line({ type: "text", text: "점" })] }],
        },
      ),
    ).toBe(
      '<h2>제목</h2><hr/><blockquote><p>인용</p></blockquote><ol start="3"><li><p>셋</p></li></ol><ul><li><p>점</p></li></ul>',
    );
  });

  it("이미지의 에셋 id 를 받은 함수로 바꾸고 캡션을 붙인다", () => {
    expect(
      write(
        { type: "image", attrs: { src: "asset1", alt: "그림" } },
        {
          type: "image",
          attrs: { src: "asset2", alt: "" },
          content: [{ type: "text", text: "캡션" }],
        },
      ),
    ).toBe(
      '<figure><img src="../images/asset1.png" alt="그림"/></figure><figure><img src="../images/asset2.png" alt=""/><figcaption>캡션</figcaption></figure>',
    );
  });

  it("빈 문단과 줄바꿈으로 끝나는 문단은 화면에 보이는 줄 수를 지킨다", () => {
    expect(write(line(), line({ type: "text", text: "가" }, { type: "hard_break" }))).toBe(
      "<p><br/></p><p>가<br/><br/></p>",
    );
  });

  it("HTML 이 합쳐 버릴 공백이 있는 문단만 공백을 지키게 한다", () => {
    expect(
      write(line({ type: "text", text: "가 나" }), line({ type: "text", text: "가  나" })),
    ).toBe('<p>가 나</p><p style="white-space: pre-wrap">가  나</p>');
  });
});

describe("정렬", () => {
  it("정한 문단과 제목에만 클래스를 적고 style 은 쓰지 않는다", () => {
    const content = [{ type: "text", text: "가" }] as const;
    expect(
      write(
        { type: "paragraph", attrs: { align: "center" }, content },
        { type: "heading", attrs: { level: 1, align: "right" }, content },
        { type: "paragraph", content },
      ),
    ).toBe('<p class="align-center">가</p><h1 class="align-right">가</h1><p>가</p>');
  });
});

describe("마크", () => {
  it("첨자는 sup 과 sub 이고 밑줄과 루비의 안쪽이다", () => {
    const underline = { type: "underline" } as const;
    expect(
      write(
        line(
          { type: "text", text: "x", marks: [underline] },
          { type: "text", text: "2", marks: [{ type: "superscript" }, underline] },
          {
            type: "text",
            text: "漢",
            marks: [{ type: "subscript" }, { type: "ruby", attrs: { reading: "한" } }],
          },
        ),
      ),
    ).toBe("<p><u>x<sup>2</sup></u><ruby><sub>漢</sub><rt>한</rt></ruby></p>");
  });

  it("각주는 noteref 와 footnote 다", () => {
    const xhtml = writeChapter(
      doc(
        line(
          { type: "text", text: "본문" },
          { type: "text", text: "[1]", marks: [{ type: "footnote", attrs: { id: "n1" } }] },
        ),
        {
          type: "footnote_block",
          attrs: { id: "n1" },
          content: [line({ type: "text", text: "풀이" })],
        },
      ),
      PAGE,
    );
    expect(xhtml).toContain('xmlns:epub="http://www.idpf.org/2007/ops"');
    expect(bodyOf(xhtml)).toBe(
      '<p>본문<a epub:type="noteref" href="#n1">[1]</a></p><aside epub:type="footnote" id="n1"><p>풀이</p></aside>',
    );
  });

  it("루비는 일부에만 다른 마크가 있어도 하나다", () => {
    const ruby = { type: "ruby", attrs: { reading: "한자" } } as const;
    expect(
      write(
        line(
          { type: "text", text: "漢", marks: [{ type: "bold" }, ruby] },
          { type: "text", text: "字", marks: [ruby] },
        ),
      ),
    ).toBe("<p><ruby><strong>漢</strong>字<rt>한자</rt></ruby></p>");
  });

  it("겹친 마크를 묶어서 쓴다", () => {
    expect(
      write(
        line(
          { type: "text", text: "가", marks: [{ type: "italic" }, { type: "bold" }] },
          { type: "text", text: "나", marks: [{ type: "bold" }] },
          { type: "text", text: "다", marks: [{ type: "strikethrough" }, { type: "underline" }] },
        ),
      ),
    ).toBe("<p><strong><em>가</em>나</strong><u><s>다</s></u></p>");
  });

  const link = (href: string) =>
    write(line({ type: "text", text: "글", marks: [{ type: "link", attrs: { href } }] }));

  it.each([
    "https://example.com/한글?a=1#b",
    "https://user:pw@[::1]:80/a",
    "HTTP://example.com",
    "mailto:author@example.com",
    "http://[::1]:8080/a",
  ])("올바른 주소는 그대로 쓴다: %s", (href) => {
    expect(link(href)).toBe(`<p><a href="${href}">글</a></p>`);
  });

  it.each([
    ["https://e.com/?a[]=1#x#y", "https://e.com/?a%5B%5D=1#x%23y"],
    ["https://e.com/100%/%41", "https://e.com/100%25/%41"],
    ["https://e.com/\uE000\uFDD0", "https://e.com/%EE%80%80%EF%B7%90"],
    ["https://e.com/a b|c", "https://e.com/a%20b%7Cc"],
  ])("epubcheck 가 거절하는 글자는 퍼센트로 바꾼다: %s", (href, written) => {
    expect(link(href)).toBe(`<p><a href="${written}">글</a></p>`);
  });

  it.each([
    "https://",
    "https://.com",
    "https:e.com",
    "http://[",
    "https://[@e",
    "http://a:99999/",
    "mailto:",
  ])("URL 로 읽히지 않는 주소는 링크만 뺀다: %s", (href) => {
    expect(link(href)).toBe("<p>글</p>");
  });
});

describe("마크업처럼 생긴 글자", () => {
  const nasty = `<script>alert(1)</script> &amp; ]]> <!-- "'`;

  it("글자로 남는다", () => {
    const written = doc(
      line({ type: "text", text: nasty, marks: [{ type: "ruby", attrs: { reading: nasty } }] }),
      { type: "image", attrs: { src: nasty, alt: nasty } },
    );
    const xhtml = writeChapter(written, { ...PAGE, title: nasty, imageSrc: (id) => id });
    expect(xhtml).not.toMatch(/<script|<!--/u);
    expect(xhtml).toContain("]]&gt; &lt;!--");
    const read = readChapter(xhtml, FILE);
    expect(plain(read.doc)).toStrictEqual(written);
    expect(read.title).toBe(nasty);
  });
});

it("작가의 글자를 NFC 로 바꾸지 않는다", () => {
  const nfd = "한글".normalize("NFD");
  expect(write(line({ type: "text", text: nfd }))).toBe(`<p>${nfd}</p>`);
});
