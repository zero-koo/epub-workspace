// @vitest-environment jsdom
import process from "node:process";
import { describe, expect, it } from "vitest";
import {
  attributeOf,
  childElements,
  MAX_DEPTH,
  NS,
  textOf,
  type XmlElement,
} from "../src/index.js";
import { ADAPTERS, attribute, element, errorCodeOf } from "./adapters.js";

/**
 * `run` 이 이 스레드에서 쓴 CPU 시간(ms). 벽시계로 재면 CI 에서 함께 도는 다른 패키지의 테스트만큼 늘어난다.
 */
function cpuTimeOf(run: () => void): number {
  const before = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}

const { xhtml, epub, opf, dc, ncx, xlink, svg } = NS;

const TREES: readonly [title: string, source: string, expected: XmlElement][] = [
  [
    "글과 요소가 섞인 순서",
    "<p>가<b>나</b>다</p>",
    element("", "p", [], ["가", element("", "b", [], ["나"]), "다"]),
  ],
  [
    "공백뿐인 글과 줄바꿈",
    "<p> <b> a </b>\n\t<i/> </p>",
    element("", "p", [], [" ", element("", "b", [], [" a "]), "\n\t", element("", "i"), " "]),
  ],
  [
    "CR 과 CRLF 는 LF 가 되고 숫자 참조로 적은 CR 은 남는다",
    "<p>a\r\nb\rc&#13;d</p>",
    element("", "p", [], ["a\nb\nc\rd"]),
  ],
  [
    "속성값의 줄바꿈과 탭은 빈칸이 되고 숫자 참조는 남는다",
    "<p a='  x\r\ny\tz&#10;&#9;w  '/>",
    element("", "p", [attribute("a", "  x y z\n\tw  ")]),
  ],
  [
    "CDATA 는 이웃한 글과 합친다",
    "<p>a<![CDATA[<b>&nbsp;&]]>c<![CDATA[]]></p>",
    element("", "p", [], ["a<b>&nbsp;&c"]),
  ],
  [
    "CDATA 속의 CRLF 도 LF 가 된다",
    "<p><![CDATA[a\r\nb\rc]]></p>",
    element("", "p", [], ["a\nb\nc"]),
  ],
  [
    "template 의 자식",
    `<template xmlns="${xhtml}"><p>x</p></template>`,
    element(xhtml, "template", [], [element(xhtml, "p", [], ["x"])]),
  ],
  ["빈 CDATA 는 글을 만들지 않는다", "<p><![CDATA[]]></p>", element("", "p")],
  [
    "주석과 처리 명령은 자리를 지키고 그 안의 엔티티는 풀지 않는다",
    "<p>a<!-- &nbsp; <b> -->b<?page  n=1 &foo; ?></p>",
    element(
      "",
      "p",
      [],
      [
        "a",
        { kind: "comment", text: " &nbsp; <b> " },
        "b",
        { kind: "instruction", target: "page", data: "n=1 &foo; " },
      ],
    ),
  ],
  [
    "루트 밖의 주석, 처리 명령, 선언은 버린다",
    "\uFEFF<?xml version='1.0' encoding='euc-kr' standalone='yes'?>\n<!-- a --><?b c?>\n<p/>\n<!-- d -->",
    element("", "p"),
  ],
  [
    "기본 이름공간은 요소에만 걸리고 안쪽에서 바뀐다",
    `<html xmlns="${xhtml}" class="a"><svg xmlns="${svg}" xmlns:x="${xlink}"><use x:href="#i" href="#j"/></svg><p xmlns=""/></html>`,
    element(
      xhtml,
      "html",
      [attribute("class", "a")],
      [
        element(
          svg,
          "svg",
          [],
          [element(svg, "use", [attribute("href", "#i", xlink), attribute("href", "#j")])],
        ),
        element("", "p"),
      ],
    ),
  ],
  [
    "epub:type 과 xml:lang",
    `<nav xmlns="${xhtml}" xmlns:epub="${epub}" epub:type="toc" xml:lang="ko"/>`,
    element(xhtml, "nav", [attribute("type", "toc", epub), attribute("lang", "ko", NS.xml)]),
  ],
  [
    "안쪽에서 다시 선언한 접두사는 그 요소와 자손에만 걸린다",
    "<a:r xmlns:a='u'><a:s xmlns:a='v'><a:t/></a:s><a:t/></a:r>",
    element("u", "r", [], [element("v", "s", [], [element("v", "t")]), element("u", "t")]),
  ],
  [
    "EPUB 2 의 OPF",
    `<opf:package xmlns:opf="${opf}" xmlns:dc="${dc}"><dc:creator opf:role="aut">김</dc:creator></opf:package>`,
    element(opf, "package", [], [element(dc, "creator", [attribute("role", "aut", opf)], ["김"])]),
  ],
  [
    "NCX",
    `<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd"><ncx xmlns="${ncx}"><text>1장</text></ncx>`,
    element(ncx, "ncx", [], [element(ncx, "text", [], ["1장"])]),
  ],
  [
    "이름 엔티티와 숫자 참조는 같은 글자가 된다",
    "<p a='&copy;&nbsp;&quot;&apos;'>&nbsp;&#160;&#xA0;&hellip;&Eacute;&eacute;&thetasym;&hearts;&amp;nbsp;&lt;&#x1F600;</p>",
    element(
      "",
      "p",
      [attribute("a", "\u00A9\u00A0\"'")],
      ["\u00A0\u00A0\u00A0\u2026\u00C9\u00E9\u03D1\u2665&nbsp;<\u{1F600}"],
    ),
  ],
  [
    "자바스크립트가 따로 쓰는 이름도 그저 이름이다",
    "<constructor __proto__='1' hasOwnProperty='2'><__proto__/></constructor>",
    element(
      "",
      "constructor",
      [attribute("__proto__", "1"), attribute("hasOwnProperty", "2")],
      [element("", "__proto__")],
    ),
  ],
  [
    "한글 이름과 NFD 글은 그대로 둔다",
    `<책 이름='${"한".normalize("NFD")}'>${"글".normalize("NFD")}</책>`,
    element("", "책", [attribute("이름", "한".normalize("NFD"))], ["글".normalize("NFD")]),
  ],
];

const MALFORMED: readonly [title: string, source: string][] = [
  ["빈 글", ""],
  ["요소가 없음", "<!-- a -->"],
  ["닫지 않은 요소", "<p><b></p>"],
  ["끝나지 않은 요소", "<p>"],
  ["끝나지 않은 태그", "<p"],
  ["열지 않은 닫는 태그", "</p>"],
  ["엇갈린 태그", "<p><b><i></b></i></p>"],
  ["루트가 둘", "<p/><p/>"],
  ["루트 뒤의 글", "<p/>x"],
  ["루트 앞의 글", "x<p/>"],
  ["루트 앞의 CDATA", "<![CDATA[a]]><p/>"],
  ["홀로 있는 &", "<p>a & b</p>"],
  ["속성값의 &", "<p a='a & b'/>"],
  ["세미콜론이 없는 엔티티", "<p>&nbsp</p>"],
  ["속성값의 <", "<p a='<'/>"],
  ["글 속의 ]]>", "<p>a ]]> b</p>"],
  ["주석 속의 --", "<p><!-- a -- b --></p>"],
  ["닫지 않은 주석", "<p><!-- a</p>"],
  ["닫지 않은 CDATA", "<p><![CDATA[a</p>"],
  ["닫지 않은 처리 명령", "<p><?a</p>"],
  ["안쪽의 XML 선언", "<p><?xml version='1.0'?></p>"],
  ["앞에 빈칸이 있는 XML 선언", " <?xml version='1.0'?><p/>"],
  ["버전이 없는 XML 선언", "<?xml encoding='UTF-8'?><p/>"],
  ["XML 선언 둘", "<?xml version='1.0'?><?xml version='1.0'?><p/>"],
  ["DOCTYPE 뒤의 XML 선언", "<!DOCTYPE p><?xml version='1.0'?><p/>"],
  ["BOM 둘", "\uFEFF\uFEFF<p/>"],
  ["DOCTYPE 뒤의 BOM", "<!DOCTYPE p>\uFEFF<p/>"],
  ["콜론이 든 처리 명령", "<p><?a:b c?></p>"],
  ["루트 밖에서 콜론이 든 처리 명령", "<?a:b c?><p/>"],
  ["물음표가 든 처리 명령 이름", "<p><?a?b?></p>"],
  ["xml:space 의 모르는 값", "<p xml:space='bad'/>"],
  ["URI 가 아닌 기본 이름공간", "<p xmlns='a b'/>"],
  ["URI 가 아닌 접두사 이름공간", "<p xmlns:a='::'/>"],
  ["포트가 숫자가 아닌 이름공간", "<p xmlns='http://a:b/'/>"],
  ["모르는 <! 구간", "<p><!ELEMENT p ANY></p>"],
  ["제어 문자", "<p>\u0001</p>"],
  ["제어 문자의 숫자 참조", "<p>&#1;</p>"],
  ["NUL 의 숫자 참조", "<p>&#0;</p>"],
  ["서로게이트의 숫자 참조", "<p>&#xD800;</p>"],
  ["짝 없는 서로게이트", "<p>\uD800</p>"],
  ["U+FFFF", "<p>\uFFFF</p>"],
  ["같은 속성 둘", "<p a='1' a='2'/>"],
  ["이름공간까지 같은 속성 둘", "<p xmlns:a='u' xmlns:b='u' a:x='1' b:x='2'/>"],
  ["따옴표가 없는 속성값", "<p a=1/>"],
  ["값이 없는 속성", "<p a/>"],
  ["붙여 쓴 속성", "<p a='1'b='2'/>"],
  ["U+10000 이상의 글자가 든 이름", "<p \u{20000}='1'/>"],
  ["숫자로 시작하는 이름", "<1p/>"],
  ["콜론이 둘인 이름", "<a:b:c xmlns:a='u'/>"],
  ["선언하지 않은 요소 접두사", "<epub:switch/>"],
  ["선언하지 않은 속성 접두사", "<p epub:type='toc'/>"],
  ["빈 이름공간에 묶은 접두사", "<p xmlns:a=''/>"],
  ["xmlns 접두사의 선언", "<p xmlns:xmlns='u'/>"],
  ["xml 접두사를 다른 이름공간에 묶음", "<p xmlns:xml='u'/>"],
  ["다른 접두사를 xml 이름공간에 묶음", `<p xmlns:a='${NS.xml}'/>`],
  ["브라우저가 실패를 알리는 요소", "<p><parsererror/></p>"],
];

describe.each(ADAPTERS)("parseXML ($platform)", ({ adapter: { parseXML } }) => {
  it.each(TREES)("%s", (_, source, expected) => {
    expect(parseXML(source)).toStrictEqual(expected);
  });

  it.each(MALFORMED)("형식이 깨진 XML 은 예외다: %s", (_, source) => {
    expect(errorCodeOf(() => parseXML(source))).toBe("malformed");
  });

  it("XHTML 이 정하지 않은 이름 엔티티는 예외다", () => {
    expect(errorCodeOf(() => parseXML("<p>&foo;</p>"))).toBe("entity");
    expect(errorCodeOf(() => parseXML("<p a='&NBSP;'/>"))).toBe("entity");
  });

  it("정한 깊이까지 읽고 그보다 깊으면 예외다", () => {
    const nested = (depth: number) => "<b>".repeat(depth) + "</b>".repeat(depth);
    expect(errorCodeOf(() => parseXML(nested(MAX_DEPTH)))).toBe("no error");
    expect(errorCodeOf(() => parseXML(nested(MAX_DEPTH + 1)))).toBe("malformed");
    expect(errorCodeOf(() => parseXML(nested(3000)))).toBe("malformed");
  });

  it("오류에 원고가 담기지 않는다", () => {
    let caught: unknown;
    try {
      parseXML("<p>비밀 원고<b></p>");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const { message, stack, cause } = caught as Error;
    expect(`${message} ${stack}`).not.toContain("비밀");
    expect(cause).toBeUndefined();
  });

  it("닫지 않은 구간을 되풀이해도 입력 길이만큼만 걸린다", () => {
    const spent = cpuTimeOf(() => {
      for (const opening of ["<!--", "<![CDATA[", "<?a ", "&a", "<!DOCTYPE a "]) {
        expect(errorCodeOf(() => parseXML(`<p>${opening.repeat(100_000)}`))).not.toBe("no error");
        expect(errorCodeOf(() => parseXML(opening.repeat(100_000)))).not.toBe("no error");
      }
    });
    // 제곱으로 늘면 한 줄에 몇 분이 걸린다.
    expect(spent).toBeLessThan(10_000);
  });

  it("이름공간 선언이 많아도 입력 길이만큼만 걸린다", () => {
    const count = 10_000;
    const declarations = Array.from({ length: count }, (_, i) => ` xmlns:a${i}="u"`).join("");
    const source = `<r${declarations}>${'<b xmlns:c="v"/>'.repeat(count)}</r>`;
    const spent = cpuTimeOf(() => expect(parseXML(source).children).toHaveLength(count));
    // 요소마다 바깥 선언을 복사하면 10초를 넘긴다.
    expect(spent).toBeLessThan(3000);
  });
});

describe("트리를 읽는 도우미", () => {
  const tree = element(
    xhtml,
    "a",
    [attribute("href", "1", xlink), attribute("href", "2")],
    ["가", { kind: "comment", text: "x" }, element(xhtml, "b", [], ["나"])],
  );

  it("이름공간이 없으면 이름공간이 없는 속성을 찾는다", () => {
    expect(attributeOf(tree, "href")).toBe("2");
    expect(attributeOf(tree, "href", xlink)).toBe("1");
    expect(attributeOf(tree, "id")).toBeUndefined();
  });

  it("자식 요소와 자손의 글을 준다", () => {
    expect(childElements(tree).map(({ name }) => name)).toStrictEqual(["b"]);
    expect(textOf(tree)).toBe("가나");
  });
});
