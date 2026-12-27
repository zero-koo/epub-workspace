import { describe, expect, it } from "vitest";
import { sanitize, sanitizeBody, svg } from "./support.js";

const RED = '<linearGradient id="red"><stop offset="0"/></linearGradient>';
const within = (body: string) => sanitizeBody(`${RED}${body}`).slice(RED.length);

describe("파일 밖", () => {
  it("루트 앞의 xml-stylesheet 를 뺀다", () => {
    expect(sanitize(`<?xml-stylesheet href="https://evil.example/x.css"?>${svg("")}`)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
  });

  it.each([
    "a.png",
    "../a.svg#red",
    "//evil.example/a",
    "/a",
    "file:///etc/passwd",
    "?#red",
    "#none",
    "#",
    "",
  ])("image 와 use 의 주소 %s 를 뺀다", (address) => {
    expect(within(`<image href="${address}" width="1"/><use xlink:href="${address}" x="1"/>`)).toBe(
      '<image width="1"/><use x="1"/>',
    );
  });

  it("xml:base 를 뺀다. 남기면 #id 가 다른 파일을 가리킨다", () => {
    expect(within('<g xml:base="https://evil.example/"><use href="#red"/></g>')).toBe(
      '<g><use href="#red"/></g>',
    );
  });

  it.each([
    ["url(https://evil.example/a.svg#red)", "none"],
    ["url('a.svg#red')", "none"],
    ["url(data:image/svg+xml,x)", "none"],
    ["url(#none)", "none"],
    [String.raw`u\72l(https://evil.example/)`, "none"],
    [String.raw`\75 rl("https://evil.example/")`, "none"],
    ["src('https://evil.example/')", "none"],
    ["image-set('https://evil.example/' 1x)", "none"],
    ["url(https://evil.example/a) blue", "blue"],
    ["url(https://evil.example/", "none"],
    ["var(--x, url(https://evil.example/))", "none"],
    ["var(--x, url(#red))", "var(--x, url(#red))"],
    ["url(#red)/* url(https://evil.example/) */blue", "url(#red) blue"],
  ])("fill 의 %s 는 %s 가 된다", (value, expected) => {
    const escaped = value.replaceAll('"', "&quot;");
    expect(within(`<g fill="${escaped}"/>`)).toBe(`<g fill="${expected}"/>`);
  });

  it("filter, mask, clip-path, marker 의 주소는 none 이 된다", () => {
    expect(
      within(
        '<g filter="blur(1px) url(a#b)" mask="url(a)" clip-path="url(a)" marker-end="url(//a)" style="mask:url(a);fill:red"/>',
      ),
    ).toBe(
      '<g filter="none" mask="none" clip-path="none" marker-end="none" style="mask:none;fill:red"/>',
    );
  });
});

describe("스타일시트", () => {
  const styled = (css: string) => within(`<style>${css}</style>`);

  it.each([
    "@import 'https://evil.example/x.css';",
    "@import url(x.css) screen;",
    String.raw`@\69mport 'x.css';`,
    "@charset 'utf-8';",
    "@namespace x url(https://evil.example/);",
    "@font-face{font-family:x;src:url(x.woff2)}",
    "&lt;!-- --&gt;",
  ])("%s 를 뺀다", (css) => {
    expect(styled(css)).toBe("<style/>");
  });

  it("주소만 none 으로 바꾸고 나머지 규칙은 남긴다", () => {
    expect(
      styled(
        "<![CDATA[<!-- a > b { fill: url(x.svg#a); stroke: red } @media (min-width: 1px) { a { mask: url('x') } } -->]]>",
      ),
    ).toBe("<style>a&gt;b{fill:none;stroke:red}@media (min-width:1px){a{mask:none}}</style>");
  });

  it("바로 넣은 큰 글꼴이 있어도 나머지 규칙은 남긴다", () => {
    const font = `@font-face{font-family:x;src:url("data:font/ttf;charset=utf-8;base64,${"AAAA".repeat(500_000)}")}`;
    expect(styled(`${font}a{fill:red}`)).toBe("<style>a{fill:red}</style>");
  });

  it("닫지 않은 주소도 없앤다", () => {
    expect(styled("a{fill:url(https://evil.example/")).toBe("<style>a{fill:none}</style>");
  });

  it("사용자 정의 속성으로 돌려 적은 주소도 없앤다", () => {
    expect(styled("a{--x:url(https://evil.example/);fill:var(--x)}")).toBe(
      "<style>a{--x:none;fill:var(--x)}</style>",
    );
  });

  it("읽을 수 없는 규칙만 뺀다", () => {
    expect(styled("a{fill:red;;x;} } b{fill:blue} c{stroke:red}")).toBe(
      "<style>a{fill:red}c{stroke:red}</style>",
    );
  });
});

describe("파일 안", () => {
  it("#id 를 가리키는 주소는 남는다", () => {
    const body =
      '<use href="#red"/><use xlink:href="#red"/><g fill="url(#red) blue" style="stroke:url(#red)"/><style>#red{fill:url(#red)}</style>';
    expect(sanitize(svg(`${RED}${body}`))).toContain(`${RED}${body}`);
  });

  it.each([
    ["image/png", "iVBORw0KGgo="],
    ["image/jpeg", "/9j/4AAQ"],
    ["image/gif", "R0lGODlhAQAB"],
    ["image/webp", "UklGRiQAAABXRUJQVlA4"],
  ])("바로 넣은 %s 는 남기고 형식은 바이트를 보고 적는다", (type, base64) => {
    const expected = `<image href="data:${type};base64,${base64}"/>`;
    expect(within(expected)).toBe(expected);
    expect(within(`<image href="data:img/x;charset=utf-8;base64,\n ${base64}"/>`)).toBe(expected);
  });

  it("래스터라고 적은 다른 바이트는 뺀다", () => {
    expect(within('<image href="data:image/png;base64,PHN2Zy8+"/>')).toBe("<image/>");
  });

  it("DOM 의 속성과 이름이 같은 id 도 남는다", () => {
    const body = '<g id="title"/><use href="#title"/><g id="body"/><use href="#body"/>';
    expect(sanitizeBody(body)).toBe(body);
  });

  it("퍼센트로 적은 주소와 따옴표를 붙인 주소도 찾는다", () => {
    expect(sanitizeBody('<g id="가"/><use href="#%EA%B0%80"/><g mask="url( \'#가\' )"/>')).toBe(
      '<g id="id-1"/><use href="#id-1"/><g mask="url(#id-1)"/>',
    );
  });
});

describe("id", () => {
  it("겹친 id 는 첫 요소만 갖는다", () => {
    expect(sanitizeBody('<g id="a"/><g id="a"/><g xml:id="a"/><use href="#a"/>')).toBe(
      '<g id="a"/><g/><g/><use href="#a"/>',
    );
  });

  it("XML 이름이 아닌 id 는 가리키는 곳과 함께 바꾼다", () => {
    expect(
      sanitizeBody(
        String.raw`<style>#a\:b,#id-1{fill:red}</style><g id="a:b"/><g id="1 2"/><g id="id-1"/><g id=""/><use href="#a:b"/><g mask="url('#1 2')"/>`,
      ),
    ).toBe(
      '<style>#id-2,#id-1{fill:red}</style><g id="id-2"/><g id="id-3"/><g id="id-1"/><g/><use href="#id-2"/><g mask="url(#id-3)"/>',
    );
  });
});
