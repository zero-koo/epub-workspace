import { describe, expect, it } from "vitest";
import { sanitize, sanitizeBody, svg } from "./support.js";

const RED = '<linearGradient id="red"><stop offset="0"/></linearGradient>';
const within = async (body: string) => (await sanitizeBody(`${RED}${body}`)).slice(RED.length);

describe("파일 밖", () => {
  it("루트 앞의 xml-stylesheet 를 뺀다", async () => {
    expect(await sanitize(`<?xml-stylesheet href="https://evil.example/x.css"?>${svg("")}`)).toBe(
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
  ])("image 와 use 의 주소 %s 를 뺀다", async (address) => {
    expect(
      await within(`<image href="${address}" width="1"/><use xlink:href="${address}" x="1"/>`),
    ).toBe('<image width="1"/><use x="1"/>');
  });

  it("xml:base 를 뺀다. 남기면 #id 가 다른 파일을 가리킨다", async () => {
    expect(await within('<g xml:base="https://evil.example/"><use href="#red"/></g>')).toBe(
      '<g><use href="#red"/></g>',
    );
  });

  it.each([
    ["url(https://evil.example/a.svg#red)", "none"],
    ["url('a.svg#red')", "none"],
    ["url(data:image/svg+xml,x)", "none"],
    ["url(#none)", "none"],
    [String.raw`\75 rl("https://evil.example/")`, "none"],
    ["src('https://evil.example/')", "none"],
    ["image-set('https://evil.example/' 1x)", "none"],
    ["url(https://evil.example/a) blue", "blue"],
    ["url(https://evil.example/", "none"],
    ["var(--x, url(https://evil.example/))", "none"],
    ["url(#red) rgb(1,2,3)", "url(#red)"],
    ["var(--x, url(#red))", "var(--x, url(#red))"],
    ["url(#red)/* url(https://evil.example/) */blue", "url(#red) blue"],
  ])("fill 의 %s 는 %s 가 된다", async (value, expected) => {
    const escaped = value.replaceAll('"', "&quot;");
    expect(await within(`<g fill="${escaped}"/>`)).toBe(`<g fill="${expected}"/>`);
  });

  it("filter, mask, clip-path, marker 의 주소는 none 이 된다", async () => {
    expect(
      await within(
        '<g filter="blur(1px) url(a#b)" mask="url(a)" clip-path="url(a)" marker-end="url(//a)" style="mask:url(a);fill:red"/>',
      ),
    ).toBe(
      '<g filter="none" mask="none" clip-path="none" marker-end="none" style="mask:none;fill:red"/>',
    );
  });
});

describe("스타일시트", () => {
  const styled = async (css: string) => await within(`<style>${css}</style>`);

  it.each([
    "@import 'https://evil.example/x.css';",
    "@import url(x.css) screen;",
    String.raw`@\69mport 'x.css';`,
    "@charset 'utf-8';",
    "@namespace x url(https://evil.example/);",
    "@font-face{font-family:x;src:url(x.woff2)}",
    "&lt;!-- --&gt;",
    "@keyframes x url(https://evil.example/){from{fill:red}}",
    "@supports f(url(https://evil.example/)){a{fill:red}}",
    "@supports (a:b) or image-set('https://evil.example/'){a{fill:red}}",
    "@media url(x);",
  ])("%s 를 뺀다", async (css) => {
    expect(await styled(css)).toBe("<style/>");
  });

  it("주소만 none 으로 바꾸고 나머지 규칙은 남긴다", async () => {
    expect(
      await styled(
        "<![CDATA[<!-- a > b { fill: url(x.svg#a); stroke: red } @media (min-width: 1px) { a { mask: url('x') } } -->]]>",
      ),
    ).toBe("<style>a&gt;b{fill:none;stroke:red}@media (min-width:1px){a{mask:none}}</style>");
  });

  it("style 속성에 적은 @규칙을 뺀다", async () => {
    expect(await within('<g style="fill:red;@keyframes x url(https://evil.example/){}"/>')).toBe(
      '<g style="fill:red"/>',
    );
  });

  it("바로 넣은 큰 글꼴이 있어도 나머지 규칙은 남긴다", async () => {
    const font = `@font-face{font-family:x;src:url("data:font/ttf;charset=utf-8;base64,${"AAAA".repeat(500_000)}")}`;
    expect(await styled(`${font}a{fill:red}`)).toBe("<style>a{fill:red}</style>");
  });

  it("닫지 않은 주소도 없앤다", async () => {
    expect(await styled("a{fill:url(https://evil.example/")).toBe("<style>a{fill:none}</style>");
  });

  it("사용자 정의 속성으로 돌려 적은 주소도 없앤다", async () => {
    expect(await styled("a{--x:url(https://evil.example/);fill:var(--x)}")).toBe(
      "<style>a{--x:none;fill:var(--x)}</style>",
    );
  });

  it("읽을 수 없는 규칙만 뺀다", async () => {
    expect(await styled("a{fill:red;;x;} } b{fill:blue} c{stroke:red}")).toBe(
      "<style>a{fill:red}c{stroke:red}</style>",
    );
  });
});

describe("주소로 읽힐 글자", () => {
  const evil = "https://evil.example/y";

  // laws.test.ts 의 seed -1837680163 이 찾은 반례와, 같은 자리에 바깥 주소를 넣은 것.
  it.each(["#a", evil])(
    "닫지 않은 따옴표가 삼킨 규칙의 주소 %s 를 남기지 않는다",
    async (address) => {
      const css = `a{fill:url(#a)aurl(#a")}a{fill:url(${address})}`;
      expect(await sanitizeBody(`<g><style>${css}</style></g>`)).toBe(
        "<g><style>a{fill:none}</style></g>",
      );
    },
  );

  it.each([
    ["content", `"url(${evil})"`],
    ["content", `"${evil}"`],
    ["content", '"//evil.example/y"'],
    ["content", '"url(#red)"'],
    ["content", '"javascript:alert(1)"'],
    ["content", '"data:text/html,x"'],
    ["content", String.raw`"u\72l(x.svg)"`],
    ["content", String.raw`"https\3a /\2f evil.example"`],
    ["content", String.raw`"\\\\evil.example\\y"`],
    ["content", `"@import 'x.css'"`],
    ["content", '"data:,x"'],
    ["content", '"file:/etc/passwd"'],
    ["font-family", `Arial, 'url(${evil})'`],
    ["font-family", `Arial, "${evil}`],
    ["font-family", String.raw`url\(x\.woff\)`],
    ["fill", `f("${evil}")`],
    ["fill", `var(--x, "url(${evil})")`],
    ["fill", `f(url(#red) "url(#none)")`],
    ["--x", `"url(${evil})"`],
  ])("%s 의 %s 를 스타일시트, style 속성, 표현 속성에서 뺀다", async (property, value) => {
    const escaped = value.replaceAll('"', "&quot;");
    const output = await within(
      `<style>a{${property}:${value}}</style><g style="${property}:${escaped}"/><g font-family="${escaped}"/>`,
    );
    expect(output).toBe(
      `<style>a{${property}:none}</style><g style="${property}:none"/><g font-family="none"/>`,
    );
  });

  it.each([
    String.raw`fill:red!\75rl\(https\:\/\/evil\.example\)`,
    String.raw`fill:red!url\(x\.svg\)`,
    `fill:${evil}`,
    "https:evil/y",
    "http:/evil/y",
    "javascript:alert(1)",
    "file:/etc/passwd",
    "data:text/html,x",
  ])("이름이나 ! 뒤에 주소를 적은 선언 %s 를 뺀다", async (declaration) => {
    expect(
      await within(
        `<style>a{${declaration};stroke:red!important}</style><g style="${declaration};stroke:red"/>`,
      ),
    ).toBe('<style>a{stroke:red!important}</style><g style="stroke:red"/>');
  });

  it("주석으로 쪼갠 주소를 잇지 않는다", async () => {
    const value = "ur/**/l(ht/**/tps:/evil.example/y)";
    expect(await within(`<g font-family="${value}" style="fill:${value}"/>`)).not.toContain("evil");
  });

  it.each([
    `[href="${evil}"]`,
    '[href="url(#red)"]',
    String.raw`.url\(x\)`,
    String.raw`.https\:\/\/evil`,
    `a:not([href^='${evil}'])`,
  ])("선택자 %s 를 쓴 규칙만 뺀다", async (selector) => {
    expect(await within(`<style>${selector}{fill:red}b{fill:blue}</style>`)).toBe(
      "<style>b{fill:blue}</style>",
    );
  });

  it("조건에 주소가 있는 @규칙을 뺀다", async () => {
    expect(await within("<style>@supports (a:/ /x){a{fill:red}}</style>")).toBe("<style/>");
  });

  it("주소가 아닌 글자는 적힌 그대로 둔다", async () => {
    const body = String.raw`<style>.data:hover,.image,[id="a/b"],.a\:b{content:"12:30 a/b; (url) \201c ";font-family:"Source Sans 3",'Image (Bold)'}</style><g font-family="'Noto Sans KR', 'Source Sans 3'" style="font-family: 'A:b', serif; --url: 1"/>`;
    const css = String.raw`<style>.data:hover,.image,[id="a/b"],.a\:b{content:"12:30 a/b; (url) “";font-family:"Source Sans 3","Image (Bold)"}</style>`;
    expect(await within(body)).toBe(`${css}${body.slice(body.indexOf("<g"))}`);
  });
});

describe("파일 안", () => {
  it("#id 를 가리키는 주소는 남는다", async () => {
    const body =
      '<use href="#red"/><use xlink:href="#red"/><g fill="url(#red) blue" style="stroke:url(#red)"/><style>#red{fill:url(#red)}</style>';
    expect(await sanitize(svg(`${RED}${body}`))).toContain(`${RED}${body}`);
  });

  it.each([
    ["image/png", "iVBORw0KGgo="],
    ["image/jpeg", "/9j/4AAQ"],
    ["image/gif", "R0lGODlhAQAB"],
    ["image/webp", "UklGRiQAAABXRUJQVlA4"],
  ])("바로 넣은 %s 는 남기고 형식은 바이트를 보고 적는다", async (type, base64) => {
    const expected = `<image href="data:${type};base64,${base64}"/>`;
    expect(await within(expected)).toBe(expected);
    expect(await within(`<image href="data:img/x;charset=utf-8;base64,\n ${base64}"/>`)).toBe(
      expected,
    );
  });

  it("래스터라고 적은 다른 바이트는 뺀다", async () => {
    expect(await within('<image href="data:image/png;base64,PHN2Zy8+"/>')).toBe("<image/>");
  });

  it("DOM 의 속성과 이름이 같은 id 도 남는다", async () => {
    const body = '<g id="title"/><use href="#title"/><g id="body"/><use href="#body"/>';
    expect(await sanitizeBody(body)).toBe(body);
  });

  it("퍼센트로 적은 주소와 따옴표를 붙인 주소도 찾는다", async () => {
    expect(
      await sanitizeBody('<g id="가"/><use href="#%EA%B0%80"/><g mask="url( \'#가\' )"/>'),
    ).toBe('<g id="id-1"/><use href="#id-1"/><g mask="url(#id-1)"/>');
  });
});

describe("주소가 아닌 값", () => {
  it.each([
    ['fill="url(#red);"', ""],
    [String.raw`fill="u\72l(https://evil.example/)"`, ""],
    ['result="shadow url#1!"', ' result="shadow url#1!"'],
    ['in="a:b"', ' in="a:b"'],
    ['font-family="a:b"', ' font-family="a:b"'],
  ])("%s", async (attribute, expected) => {
    // 읽을 수 없는 색은 브라우저처럼 없는 것으로 본다. `none` 으로 바꾸면 검은 그림이 사라진다.
    expect(await within(`<g ${attribute}/>`)).toBe(`<g${expected}/>`);
  });

  it("title 과 desc 는 글만 남긴다", async () => {
    expect(await within("<title>가<tspan>나</tspan></title><desc><g/></desc>")).toBe(
      "<title>가나</title><desc/>",
    );
  });
});

describe("id", () => {
  it("새 이름은 스타일시트가 이미 쓰는 이름을 비킨다", async () => {
    const style = "<style>#id-1{fill:red}</style>";
    expect(await sanitizeBody(`${style}<g id="가"/>`)).toBe(`${style}<g id="id-2"/>`);
  });

  it("겹친 id 는 첫 요소만 갖는다", async () => {
    expect(await sanitizeBody('<g id="a"/><g id="a"/><g xml:id="a"/><use href="#a"/>')).toBe(
      '<g id="a"/><g/><g/><use href="#a"/>',
    );
  });

  it("XML 이름이 아닌 id 는 가리키는 곳과 함께 바꾼다", async () => {
    expect(
      await sanitizeBody(
        String.raw`<style>#a\:b,#id-1{fill:red}</style><g id="a:b"/><g id="1 2"/><g id="id-1"/><g id=""/><use href="#a:b"/><g mask="url('#1 2')"/>`,
      ),
    ).toBe(
      '<style>#id-2,#id-1{fill:red}</style><g id="id-2"/><g id="id-3"/><g id="id-1"/><g/><use href="#id-2"/><g mask="url(#id-3)"/>',
    );
  });
});
