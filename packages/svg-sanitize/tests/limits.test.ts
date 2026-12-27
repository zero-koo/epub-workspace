import { describe, expect, it } from "vitest";
import { MAX_SVG_BYTES, SvgError, sanitizeSvg } from "../src/index.js";
import { codeOf, errorOf, svg } from "./support.js";

const PADDING = svg("").length;
const sized = (bytes: number) => svg(" ".repeat(bytes - PADDING));
/** `<` 를 `count` 개 가진 그림. */
const marked = (count: number) => svg("<g/>".repeat(count - 5));

const nested = (depth: number) => svg("<g>".repeat(depth - 1) + "</g>".repeat(depth - 1));

/** `<use>` 가 한 겹마다 열 배로 는다. */
const useLaughs = svg(
  `<g id="u0"/>${Array.from(
    { length: 9 },
    (_, at) => `<g id="u${at + 1}">${`<use href="#u${at}"/>`.repeat(10)}</g>`,
  ).join("")}`,
);

describe("거절", () => {
  it.each([
    ["XXE", `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg("&x;")}`, "doctype"],
    ["외부 DTD", `<!DOCTYPE svg SYSTEM "https://evil.example/x.dtd">${svg("")}`, "doctype"],
    [
      "billion laughs",
      `<!DOCTYPE svg [<!ENTITY a "ha"><!ENTITY b "${"&a;".repeat(10)}">]>${svg("&b;")}`,
      "doctype",
    ],
    ["정하지 않은 엔티티", svg("&nope;"), "entity"],
    ["<use> 로 만든 billion laughs", useLaughs, "too-complex"],
    ["자기를 부르는 <use>", svg('<g id="a"><use href="#a"/></g>'), "too-complex"],
    ["크기", sized(MAX_SVG_BYTES + 1), "too-large"],
    ["깊이", nested(257), "malformed"],
    ["태그 수", marked(200_001), "too-complex"],
    [
      "속성 수",
      svg(`<g ${Array.from({ length: 257 }, (_, at) => `a${at}="1"`).join(" ")}/>`),
      "too-complex",
    ],
    ["속성값의 길이", svg(`<g x="${" ".repeat(100_001)}"/>`), "too-complex"],
    ["그림이 아닌 주소의 길이", svg(`<use href="#${" ".repeat(100_000)}"/>`), "too-complex"],
    ["CSS 의 크기", svg(`<style>${"a{b:c}".repeat(170_000)}</style>`), "too-complex"],
    ["CSS 의 오류 수", svg(`<style>a{${"x;".repeat(1001)}}</style>`), "too-complex"],
    ["CSS 의 깊이", svg(`<style>${"@media x{".repeat(50_000)}</style>`), "too-complex"],
    ["깨진 XML", "<svg", "malformed"],
    ["UTF-8 이 아닌 바이트", new Uint8Array([0x3c, 0xff, 0xff]), "malformed"],
    ["빈 파일", "", "malformed"],
    ["HTML", '<html xmlns="http://www.w3.org/1999/xhtml"/>', "not-svg"],
    ["이름공간이 없는 svg", "<svg/>", "not-svg"],
  ])("%s", async (_, source, code) => {
    expect(await codeOf(source)).toBe(code);
  });

  it("오류에 원본의 글과 원래 오류를 담지 않는다", async () => {
    const error = await errorOf(() => sanitizeSvg(new TextEncoder().encode("<svg>원고</g>")));
    expect(error).toBeInstanceOf(SvgError);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("원고");
    expect(error).not.toHaveProperty("cause");
  });
});

describe("상한까지는 받는다", () => {
  it.each([
    ["크기", sized(MAX_SVG_BYTES)],
    ["깊이", nested(256)],
    ["태그 수", marked(190_000)],
  ])("%s", async (_, source) => {
    expect(await codeOf(source)).toBeUndefined();
  });

  it("이스케이프로 상한을 넘게 늘어나는 결과는 거절한다", async () => {
    expect(await codeOf(svg(`<text>${">".repeat(9_000_000)}</text>`))).toBe("too-large");
  });
});

it("potrace 가 적는 DOCTYPE 을 읽는다", async () => {
  const doctype =
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 20010904//EN" "http://www.w3.org/TR/2001/REC-SVG-20010904/DTD/svg10.dtd">';
  expect(await codeOf(`${doctype}${svg("")}`)).toBeUndefined();
});

it("SVG 1.1 의 DOCTYPE 과 UTF-16 을 읽는다", async () => {
  const doctype =
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">';
  const source = `\uFEFF<?xml version="1.0" encoding="utf-16"?>${doctype}${svg("<text>글</text>")}`;
  const utf16 = new Uint8Array(
    new Uint16Array(Array.from(source, (char) => char.charCodeAt(0))).buffer,
  );
  expect(new TextDecoder().decode(await sanitizeSvg(utf16))).toBe(
    '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"><text>글</text></svg>',
  );
});

it("앞에서 읽은 CSS 가 다음 CSS 를 읽는 데 끼어들지 않는다", async () => {
  // 앞의 여는 괄호가 css-tree 에 남으면 뒤의 것을 영원히 읽는다.
  const open = `<style>${"(".repeat(12)}</style>`;
  expect(await codeOf(svg(`${open}<style>f();)f(</style>`))).toBeUndefined();
  expect(await codeOf(svg(`${open}<g style="{,})f(url(x)"/>`))).toBeUndefined();
});
