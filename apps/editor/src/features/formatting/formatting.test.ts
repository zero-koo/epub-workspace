// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ALIGNS, alignmentOf, setAlignment } from "./alignment.js";
import { emptyParagraph, INSERTS, KINDS, kindOf, setKind } from "./blocks.js";
import { insertFootnote } from "./footnotes.js";
import { clearMarks, isMarkOn, toggleScript } from "./marks.js";
import { hrefFrom, linkTarget, rubyTarget, setLink, setRuby } from "./rubyAndLink.js";
import { open, paste, pasteText, press, saved, select, type } from "./testEditor.js";

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("../../ui/notices.js", () => ({ notify }));

type Marks = readonly object[];
const text = (value: string, ...marks: Marks) =>
  (marks.length === 0 ? { type: "text", text: value } : { type: "text", text: value, marks }) as {
    type: "text";
    text: string;
  };
const paragraph = (...content: object[]) =>
  content.length === 0 ? { type: "paragraph" } : { type: "paragraph", content };
const heading = (level: 1 | 2 | 3, value: string) =>
  ({ type: "heading", attrs: { level }, content: [text(value)] }) as const;
const quote = (...content: object[]) => ({ type: "blockquote", content }) as const;
const item = (...content: object[]) => ({ type: "list_item", content }) as const;
const bullets = (...content: object[]) => ({ type: "bullet_list", content }) as const;
const numbers = (...content: object[]) =>
  ({ type: "ordered_list", attrs: { start: 1 }, content }) as const;

const ruby = (reading: string) => ({ type: "ruby", attrs: { reading } });
const link = (href: string) => ({ type: "link", attrs: { href } });
const [bold, italic] = [{ type: "bold" }, { type: "italic" }];

const RESULTS = new Map<string, object[]>([
  ["장면 전환", [{ type: "horizontal_rule" }, paragraph(text("글"))]],
  ["제목 1", [heading(1, "글")]],
  ["제목 2", [heading(2, "글")]],
  ["제목 3", [heading(3, "글")]],
  ["인용", [quote(paragraph(text("글")))]],
  ["번호 목록", [numbers(item(paragraph(text("글"))))]],
  ["글머리 목록", [bullets(item(paragraph(text("글"))))]],
]);

describe("넣기 메뉴와 줄 처음에 치는 표시", () => {
  it.each(INSERTS)("「$label」을 넣은 것과 $mark 를 친 것이 같다", ({ label, mark, insert }) => {
    const chosen = open(paragraph());
    insert(chosen);
    type(chosen, "글");
    expect(saved(chosen)).toEqual(RESULTS.get(label));

    const typed = open(paragraph());
    type(typed, mark === "***" ? mark : `${mark} `);
    type(typed, "글");
    expect(saved(typed)).toEqual(RESULTS.get(label));
  });

  it.each(INSERTS)("각주 앞의 마지막 문단에 「$label」을 넣어도 이어 쓸 수 있다", ({ insert }) => {
    const note = { type: "footnote_block", attrs: { id: "a" }, content: [paragraph(text("각주"))] };
    const editor = open(paragraph(), note);
    insert(editor);
    type(editor, "글");
    expect(saved(editor).at(-1)).toEqual(note);
  });

  it("표시를 친 뒤 Backspace 를 누르면 친 글자로 돌아온다", () => {
    const editor = open(paragraph());
    type(editor, "# ");
    press(editor, "Backspace");
    expect(saved(editor)).toEqual([paragraph(text("# "))]);
  });

  it("줄 가운데와 이미지의 캡션에서는 표시를 바꾸지 않는다", () => {
    const image = { type: "image", attrs: { src: "asset", alt: "" }, content: [text("설명")] };
    const editor = open(paragraph(text("앞")), image);
    editor.commands.setTextSelection(2);
    type(editor, "***- # ");
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 1);
    type(editor, "# ");
    type(editor, "> ");
    expect(saved(editor)).toEqual([
      paragraph(text("앞***- # ")),
      { ...image, content: [text("# > 설명")] },
    ]);
  });

  it("커서가 빈 문단에 있을 때만 「+」의 자리가 있다", () => {
    const editor = open(paragraph(text("글")), paragraph(), bullets(item(paragraph())));
    editor.commands.setTextSelection(1);
    expect(emptyParagraph(editor.state)).toBeNull();
    editor.commands.setTextSelection(4);
    expect(emptyParagraph(editor.state)).toBe(3);
    editor.commands.setTextSelection(8);
    expect(emptyParagraph(editor.state)).toBeNull();
  });
});

describe("문단 종류", () => {
  const Looks = {
    body: paragraph(text("글")),
    heading1: heading(1, "글"),
    heading2: heading(2, "글"),
    heading3: heading(3, "글"),
    quote: quote(paragraph(text("글"))),
  };

  it.each(KINDS.flatMap((from) => KINDS.map((to) => ({ from, to }))))(
    "$from.label 을 $to.label 로 바꾼다",
    ({ from, to }) => {
      const editor = open(Looks[from.value]);
      select(editor, "글");
      setKind(editor, to.value);
      expect(saved(editor)).toEqual([Looks[to.value]]);
      expect(kindOf(editor.state)).toBe(to.value);
      expect(editor.state.selection.empty).toBe(false);
    },
  );

  it("여러 문단을 한 번에 바꾸고 한 번에 되돌린다", () => {
    const before = [heading(1, "가"), quote(paragraph(text("나")), paragraph(text("다")))];
    const editor = open(...before);
    editor.commands.selectAll();
    expect(kindOf(editor.state)).toBe("mixed");
    setKind(editor, "body");
    expect(saved(editor)).toEqual([
      paragraph(text("가")),
      paragraph(text("나")),
      paragraph(text("다")),
    ]);
    editor.commands.undo();
    expect(saved(editor)).toEqual(before);
  });

  it("목록의 글을 제목으로 바꾸면 목록에서 나오고, 인용으로 바꾸면 목록째 감싼다", () => {
    const list = bullets(
      item(paragraph(text("가"))),
      item(paragraph(text("나"))),
      item(paragraph(text("다"))),
    );
    const editor = open(list);
    select(editor, "나");
    setKind(editor, "heading2");
    expect(saved(editor)).toEqual([
      bullets(item(paragraph(text("가")))),
      heading(2, "나"),
      bullets(item(paragraph(text("다")))),
    ]);
    const other = open(list);
    select(other, "나");
    setKind(other, "quote");
    expect(saved(other)).toEqual([{ type: "blockquote", content: [list] }]);
  });

  it("모두 골라 바꿔도 각주의 글은 그대로다", () => {
    const note = { type: "footnote_block", attrs: { id: "a" }, content: [paragraph(text("각주"))] };
    const editor = open(heading(1, "가"), quote(paragraph(text("나"))), note);
    editor.commands.selectAll();
    setKind(editor, "quote");
    expect(saved(editor)).toEqual([quote(paragraph(text("가")), paragraph(text("나"))), note]);
    editor.commands.selectAll();
    setKind(editor, "heading1");
    expect(saved(editor)).toEqual([heading(1, "가"), heading(1, "나"), note]);
  });

  it("이미지를 함께 골라도 이미지와 캡션은 그대로다", () => {
    const image = { type: "image", attrs: { src: "asset", alt: "" }, content: [text("설명")] };
    const editor = open(paragraph(text("가")), image, paragraph(text("나")));
    editor.commands.selectAll();
    setKind(editor, "heading1");
    expect(saved(editor)).toEqual([heading(1, "가"), image, heading(1, "나")]);
  });
});

const aligned = (align: string, node: object) => ({
  ...node,
  attrs: { ...("attrs" in node ? (node.attrs as object) : {}), align },
});

describe("정렬", () => {
  it.each(ALIGNS)("문단과 제목을 한 번에 「$label」로 맞추고 한 번에 되돌린다", ({ value }) => {
    const before = [aligned("right", heading(1, "가")), paragraph(text("나"))];
    const editor = open(...before);
    editor.commands.selectAll();
    expect(alignmentOf(editor.state)).toBe("mixed");
    setAlignment(editor, value);
    const plain = [heading(1, "가"), paragraph(text("나"))];
    expect(saved(editor)).toEqual(
      value === "auto" ? plain : plain.map((node) => aligned(value, node)),
    );
    expect(alignmentOf(editor.state)).toBe(value);
    expect(editor.state.selection.empty).toBe(false);
    editor.commands.undo();
    expect(saved(editor)).toEqual(before);
  });

  it("목록과 인용 안의 문단도 맞추고 이미지와 각주는 그대로 둔다", () => {
    const image = { type: "image", attrs: { src: "asset", alt: "" }, content: [text("설명")] };
    const note = { type: "footnote_block", attrs: { id: "a" }, content: [paragraph(text("각주"))] };
    const editor = open(
      bullets(item(paragraph(text("가")))),
      quote(paragraph(text("나"))),
      image,
      note,
    );
    editor.commands.selectAll();
    setAlignment(editor, "center");
    expect(saved(editor)).toEqual([
      bullets(item(aligned("center", paragraph(text("가"))))),
      quote(aligned("center", paragraph(text("나")))),
      image,
      note,
    ]);
    select(editor, "설명");
    expect(alignmentOf(editor.state)).toBeNull();
  });

  it("문단 종류를 바꾸거나 표시를 쳐도 정렬이 남는다", () => {
    const editor = open(aligned("center", paragraph(text("글"))));
    select(editor, "글");
    for (const { value } of [...KINDS, ...KINDS.toReversed()]) {
      setKind(editor, value);
      expect(alignmentOf(editor.state)).toBe("center");
    }
    const typed = open(aligned("center", paragraph()));
    type(typed, "## 장");
    expect(saved(typed)).toEqual([aligned("center", heading(2, "장"))]);
  });
});

describe("첨자", () => {
  const [sup, sub] = [{ type: "superscript" }, { type: "subscript" }];

  it("켜고 끄고, 하나를 켜면 다른 하나가 꺼진다", () => {
    const editor = open(paragraph(text("x2")));
    select(editor, "2");
    toggleScript(editor, "superscript");
    expect(saved(editor)).toEqual([paragraph(text("x"), text("2", sup))]);
    toggleScript(editor, "subscript");
    expect(saved(editor)).toEqual([paragraph(text("x"), text("2", sub))]);
    toggleScript(editor, "subscript");
    expect(saved(editor)).toEqual([paragraph(text("x2"))]);
  });

  it("고른 글이 없어도 이어 칠 글에 걸고 바꾼다", () => {
    const editor = open(paragraph());
    toggleScript(editor, "subscript");
    type(editor, "가");
    toggleScript(editor, "superscript");
    type(editor, "나");
    toggleScript(editor, "superscript");
    type(editor, "다");
    expect(saved(editor)).toEqual([paragraph(text("가", sub), text("나", sup), text("다"))]);
  });

  it("각주의 참조 표시에는 걸리지 않고 각주가 남는다", () => {
    const reference = text("1", { type: "footnote", attrs: { id: "a" } });
    const note = { type: "footnote_block", attrs: { id: "a" }, content: [paragraph(text("각주"))] };
    const editor = open(paragraph(text("가"), reference), note);
    editor.commands.setTextSelection({ from: 1, to: 3 });
    toggleScript(editor, "superscript");
    expect(saved(editor)).toEqual([paragraph(text("가", sup), reference), note]);
    toggleScript(editor, "superscript");
    expect(saved(editor)).toEqual([paragraph(text("가"), reference), note]);
  });
});

describe("글자 서식 지우기", () => {
  it("글자의 서식만 지우고 글, 루비, 링크, 각주, 이미지, 정렬, 문단 종류는 남긴다", () => {
    const keep = [ruby("무림"), link("https://example.com")];
    const reference = { type: "footnote", attrs: { id: "a" } };
    const image = {
      type: "image",
      attrs: { src: "asset", alt: "" },
      content: [text("설명", bold)],
    };
    const note = {
      type: "footnote_block",
      attrs: { id: "a" },
      content: [paragraph(text("각주", italic))],
    };
    const editor = open(
      aligned("center", {
        ...heading(1, ""),
        content: [
          text("武林", bold, italic, { type: "underline" }, ...keep),
          text("2", { type: "strikethrough" }, { type: "superscript" }),
          text("1", bold, reference),
        ],
      }),
      image,
      bullets(item(paragraph(text("가", { type: "subscript" })))),
      note,
    );
    editor.commands.selectAll();
    clearMarks(editor);
    expect(saved(editor)).toEqual([
      aligned("center", {
        ...heading(1, ""),
        content: [text("武林", ...keep), text("2"), text("1", reference)],
      }),
      { ...image, content: [text("설명")] },
      bullets(item(paragraph(text("가")))),
      { ...note, content: [paragraph(text("각주"))] },
    ]);
  });

  it("고른 글에서만 지우고 한 번에 되돌린다", () => {
    const before = [paragraph(text("무림의 고수", bold, italic))];
    const editor = open(...before);
    select(editor, "의 ");
    clearMarks(editor);
    expect(saved(editor)).toEqual([
      paragraph(text("무림", bold, italic), text("의 "), text("고수", bold, italic)),
    ]);
    editor.commands.undo();
    expect(saved(editor)).toEqual(before);
  });
});

describe("글자 서식", () => {
  it.each([
    ["bold", "toggleBold"],
    ["italic", "toggleItalic"],
    ["underline", "toggleUnderline"],
    ["strikethrough", "toggleStrike"],
  ] as const)("%s 를 켜고 끈다", (name, command) => {
    const editor = open(paragraph(text("무림의 고수")));
    select(editor, "무림");
    editor.commands[command]();
    expect(saved(editor)).toEqual([paragraph(text("무림", { type: name }), text("의 고수"))]);
    editor.commands[command]();
    expect(saved(editor)).toEqual([paragraph(text("무림의 고수"))]);
  });
});

describe("루비", () => {
  it("넣고 고치고 뺀다", () => {
    const editor = open(paragraph(text("武林의 고수")));
    select(editor, "武林");
    setRuby(editor, " 무림 ");
    expect(saved(editor)).toEqual([paragraph(text("武林", ruby("무림")), text("의 고수"))]);

    // 일부만 골라도 루비 전체를 고친다.
    select(editor, "林");
    expect(rubyTarget(editor.state)).toMatchObject({ isOn: true, value: "무림" });
    setRuby(editor, "강호");
    expect(saved(editor)).toEqual([paragraph(text("武林", ruby("강호")), text("의 고수"))]);
    setRuby(editor, "  ");
    expect(saved(editor)).toEqual([paragraph(text("武林의 고수"))]);
  });

  it("여러 마크가 섞인 글에도 읽기가 하나다", () => {
    const editor = open(paragraph(text("武", bold), text("林", italic), text("人")));
    select(editor, "武林人");
    setRuby(editor, "무림인");
    expect(editor.view.dom.querySelectorAll("rt")).toHaveLength(1);
    expect(saved(editor)).toEqual([
      paragraph(
        text("武", bold, ruby("무림인")),
        text("林", italic, ruby("무림인")),
        text("人", ruby("무림인")),
      ),
    ]);
  });

  it("읽기가 같은 루비가 맞붙으면 읽기도 잇는다", () => {
    const editor = open(paragraph(text("各", ruby("각")), text("各")));
    editor.commands.setTextSelection({ from: 2, to: 3 });
    setRuby(editor, "각");
    expect(saved(editor)).toEqual([paragraph(text("各各", ruby("각각")))]);
  });

  it("문단이나 줄바꿈을 넘으면 넣지 않는다", () => {
    const editor = open(
      paragraph(text("가"), { type: "hard_break" }, text("나")),
      paragraph(text("다")),
    );
    editor.commands.setTextSelection({ from: 1, to: 4 });
    expect(rubyTarget(editor.state)).toBeNull();
    editor.commands.setTextSelection({ from: 3, to: 7 });
    expect(rubyTarget(editor.state)).toBeNull();
  });
});

describe("링크", () => {
  it.each([
    ["example.com", "https://example.com"],
    [" www.example.com/글?q=1#a ", "https://www.example.com/글?q=1#a"],
    ["example.com:8080/a", "https://example.com:8080/a"],
    ["//example.com", "https://example.com"],
    ["http://example.com", "http://example.com"],
    ["HTTPS://example.com", "HTTPS://example.com"],
    ["mailto:me@example.com", "mailto:me@example.com"],
    ["me@example.com", "mailto:me@example.com"],
  ])("%j 는 %j 가 된다", (input, href) => {
    expect(hrefFrom(input)).toBe(href);
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,a",
    "ftp://example.com",
    "file:///etc/passwd",
    "tel:010-1234-5678",
    "https:example.com",
    "https://",
    "https://.com",
    "mailto:",
    "낱말",
    "",
  ])("%j 는 거절한다", (input) => {
    expect(hrefFrom(input)).toBeNull();
  });

  it("넣고 고치고 뺀다", () => {
    const editor = open(paragraph(text("여기를 보세요")));
    select(editor, "여기");
    setLink(editor, "https://a.example");
    select(editor, "기");
    expect(linkTarget(editor.state)?.value).toBe("https://a.example");
    setLink(editor, "https://b.example");
    expect(saved(editor)).toEqual([
      paragraph(text("여기", link("https://b.example")), text("를 보세요")),
    ]);
    setLink(editor, null);
    expect(saved(editor)).toEqual([paragraph(text("여기를 보세요"))]);
  });

  it("각주가 든 글에 걸어도 각주가 남는다", () => {
    const editor = open(paragraph(text("앞뒤")));
    select(editor, "앞");
    insertFootnote(editor);
    type(editor, "각주");
    editor.commands.setTextSelection({ from: 1, to: 4 });
    setLink(editor, "https://a.example");
    const [body, note] = saved(editor);
    expect(body).toMatchObject({
      content: [
        { text: "앞", marks: [link("https://a.example")] },
        { text: "1", marks: [{ type: "footnote" }] },
        { text: "뒤", marks: [link("https://a.example")] },
      ],
    });
    expect(note).toMatchObject({ type: "footnote_block", content: [paragraph(text("각주"))] });
  });
});

const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8">
<style>p.MsoNormal{color:red}</style><!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]--></head>
<body lang=KO><!--StartFragment-->
<h1>1화<o:p></o:p></h1>
<p class=MsoNormal><b><span lang=EN-US style='font-size:20.0pt;color:red'>굵은</span></b> <i>기운</i><u>밑줄</u><s>취소</s><o:p></o:p></p>
<table class=MsoTableGrid><tr><td><p class=MsoNormal>칸 하나</p></td><td><p class=MsoNormal>칸 둘</p></td></tr></table>
<p class=MsoNormal><img width=10 src="file:///C:/Users/me/image001.png" v:shapes="x"></p>
<!--EndFragment--></body></html>`;

const WEB = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h2>제목</h2>
<div><span style="font-weight:700">굵게</span><a href="/relative">안 되는 링크</a><a href="https://example.com/a">링크</a><script>alert(1)</script></div>
<ul><li>하나</li><ul><li>둘</li></ul></ul><table><tr><td>가</td><td>나</td></tr></table>
<p><ruby>東<rp>(</rp><rt>とう</rt><rp>)</rp>京<rt>きょう</rt></ruby><img src="https://example.com/a.png"><img src="data:image/png;base64,AA"></p>
<video src="https://example.com/v.mp4"></video><pre><code>코드</code></pre><h5>작은 제목</h5></b>`;

describe("붙여 넣기", () => {
  it("Word 에서 복사한 글은 스키마의 서식만 남는다", () => {
    const editor = open(paragraph());
    paste(editor, WORD);
    expect(saved(editor)).toEqual([
      heading(1, "1화"),
      paragraph(
        text("굵은", bold),
        text(" "),
        text("기운", italic),
        text("밑줄", { type: "underline" }),
        text("취소", { type: "strikethrough" }),
      ),
      paragraph(text("칸 하나")),
      paragraph(text("칸 둘")),
      paragraph(),
    ]);
    expect(notify).toHaveBeenLastCalledWith(
      "밖에 있는 이미지 1장은 붙이지 않았습니다. 파일로 넣어 주세요.",
    );
  });

  it("웹에서 복사한 글은 스키마의 서식만 남는다", () => {
    const editor = open(paragraph());
    paste(editor, WEB);
    expect(saved(editor)).toEqual([
      heading(2, "제목"),
      paragraph(
        text("굵게", bold),
        text("안 되는 링크"),
        text("링크", link("https://example.com/a")),
      ),
      bullets(item(paragraph(text("하나")), bullets(item(paragraph(text("둘")))))),
      paragraph(text("가")),
      paragraph(text("나")),
      paragraph(text("東", ruby("とう")), text("京", ruby("きょう"))),
      paragraph(text("코드")),
      paragraph(text("작은 제목")),
    ]);
    expect(notify).toHaveBeenLastCalledWith(
      "밖에 있는 이미지 2장은 붙이지 않았습니다. 파일로 넣어 주세요.",
    );
  });

  it.each([
    ['<p style="text-align: center">글</p>', "center"],
    ['<p align="right">글</p>', "right"],
    ['<div style="text-align: justify"><p>글</p></div>', "justify"],
    ["<center><p>글</p></center>", "center"],
    ['<div style="text-align: center"> <b></b>글</div>', "center"],
    ["<center>글</center>", "center"],
    ['<h5 align="center">글</h5>', "center"],
    ['<div align="right"><div>글</div><p>아래</p></div>', "right"],
    ['<div align="center"><p style="text-align: start">글</p></div>', undefined],
    ["<p>글</p>", undefined],
  ])("정렬을 읽는다: %s", (html, align) => {
    const editor = open(paragraph());
    paste(editor, `${html}<p>뒤</p>`);
    const plain = paragraph(text("글"));
    expect(saved(editor)[0]).toEqual(align === undefined ? plain : aligned(align, plain));
  });

  it("첨자를 읽고, 이 편집기에서 복사한 정렬과 첨자도 남는다", () => {
    const editor = open(paragraph());
    paste(
      editor,
      '<p align="center">x<sup>2</sup>H<span style="vertical-align: sub">3</span></p><p>뒤</p>',
    );
    const expected = [
      aligned(
        "center",
        paragraph(
          text("x"),
          text("2", { type: "superscript" }),
          text("H"),
          text("3", { type: "subscript" }),
        ),
      ),
      paragraph(text("뒤")),
    ];
    expect(saved(editor)).toEqual(expected);
    editor.commands.selectAll();
    const { view } = editor;
    const html = view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;
    const other = open(paragraph());
    paste(other, html);
    expect(saved(other)).toEqual(expected);
  });

  it("정렬한 문단 하나를 빈 문단에 붙이면 정렬이 남고, 글 가운데에 붙이면 글만 들어간다", () => {
    const html = '<p style="text-align: center">가</p>';
    const empty = open(paragraph());
    paste(empty, html);
    type(empty, "나");
    expect(saved(empty)).toEqual([aligned("center", paragraph(text("가나")))]);
    const middle = open(paragraph(text("앞뒤")));
    middle.commands.setTextSelection(2);
    paste(middle, html);
    expect(saved(middle)).toEqual([paragraph(text("앞가뒤"))]);
  });

  it("인용과 목록에 바로 적힌 글의 정렬을 읽고, 줄바꿈으로 문단을 나누지 않는다", () => {
    const editor = open(paragraph());
    paste(
      editor,
      '<p>앞</p><blockquote style="text-align: right">가<br>나</blockquote><ul><li style="text-align: center">다<ul><li>라</li></ul></li></ul>',
    );
    expect(saved(editor)).toEqual([
      paragraph(text("앞")),
      {
        type: "blockquote",
        content: [aligned("right", paragraph(text("가"), { type: "hard_break" }, text("나")))],
      },
      bullets(
        item(
          aligned("center", paragraph(text("다"))),
          bullets(item(aligned("center", paragraph(text("라"))))),
        ),
      ),
    ]);
  });

  it("커서가 빈 문단에 있어도 정렬한 글을 놓은 자리에 넣는다", () => {
    const editor = open(paragraph(), paragraph(text("앞뒤")));
    editor.commands.setTextSelection(1);
    editor.view.posAtCoords = () => ({ pos: 4, inside: 0, affinity: 1 });
    const html = '<p style="text-align: center">가</p>';
    const event = new Event("drop", { bubbles: true, cancelable: true });
    const getData = (kind: string) => (kind === "text/html" ? html : "");
    editor.view.dom.dispatchEvent(
      Object.assign(event, { clientX: 0, clientY: 0, dataTransfer: { getData, files: [] } }),
    );
    expect(saved(editor)).toEqual([paragraph(), paragraph(text("앞가뒤"))]);
  });

  it("위첨자와 아래첨자를 함께 고르면 어느 쪽도 켜지지 않은 것이다", () => {
    const up = text("가", { type: "superscript" });
    const down = text("나", { type: "subscript" });
    const editor = open(paragraph(up, down));
    select(editor, "가나");
    expect(["superscript", "subscript"].map((name) => isMarkOn(editor, name))).toEqual([
      false,
      false,
    ]);
    select(editor, "가");
    expect(isMarkOn(editor, "superscript")).toBe(true);
  });

  it("읽기가 같은 루비가 맞붙어 있으면 읽기도 잇는다", () => {
    const editor = open(paragraph());
    paste(
      editor,
      "<p><ruby>各<rt>각</rt>各<rt>각</rt></ruby> <ruby>佳<rt>가</rt></ruby><ruby>家<rt>가</rt></ruby></p>",
    );
    expect(saved(editor)).toEqual([
      paragraph(text("各各", ruby("각각")), text(" "), text("佳家", ruby("가가"))),
    ]);
  });

  it("다른 사이트의 ProseMirror 편집기에서 온 이미지도 빼고 알린다", () => {
    notify.mockClear();
    const editor = open(paragraph());
    paste(editor, '<p data-pm-slice="1 1 []">앞<img src="https://example.com/a.png">뒤</p>');
    expect(saved(editor)).toEqual([paragraph(text("앞뒤"))]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("이 편집기에서 복사한 이미지는 대체 텍스트와 함께 남고 알리지 않는다", () => {
    notify.mockClear();
    const image = { type: "image", attrs: { src: "asset", alt: "검" }, content: [text("설명")] };
    const from = open(paragraph(text("가")), image, paragraph(text("나")));
    from.commands.selectAll();
    const { dom } = from.view.serializeForClipboard(from.state.selection.content());
    const editor = open(paragraph());
    paste(editor, dom.innerHTML);
    expect(saved(editor)).toEqual(saved(from));
    expect(notify).not.toHaveBeenCalled();
  });

  it("이미지를 파일로 받은 뒤 글을 붙여도 앞의 이미지를 알리지 않는다", () => {
    notify.mockClear();
    const editor = open(paragraph());
    editor.storage.imageEditing.connect(
      new Proxy({}, { get: () => () => new Promise(() => {}) }) as never,
    );
    paste(
      editor,
      '<img src="https://example.com/a.png">',
      new File(["a"], "a.png", { type: "image/png" }),
    );
    pasteText(editor, "글");
    expect(notify).not.toHaveBeenCalled();
  });

  it("이미지가 없으면 알리지 않는다", () => {
    notify.mockClear();
    paste(open(paragraph()), "<p>글</p>");
    expect(notify).not.toHaveBeenCalled();
  });
});
