import { expect, it } from "vitest";
import { leftovers, sanitize, sanitizeBody, svg } from "./support.js";

const DOT = '<circle r="1"/>';

/** 그림 하나와 함께 넣으면 그림만 남아야 하는 것. */
const REMOVED: readonly (readonly [title: string, attack: string])[] = [
  ["스크립트", "<script>alert(1)</script>"],
  ["주소로 부르는 스크립트", '<script href="https://evil.example/x.js"/>'],
  ["접두사를 붙인 스크립트", '<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'],
  ["HTML 의 스크립트", '<script xmlns="http://www.w3.org/1999/xhtml">alert(1)</script>'],
  [
    "foreignObject",
    '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml" onload="alert(1)">글</body></foreignObject>',
  ],
  ["iframe", '<iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:alert(1)"/>'],
  ["href 를 바꾸는 animate", '<animate attributeName="href" values="javascript:alert(1)"/>'],
  ["xlink:href 를 바꾸는 set", '<set attributeName="xlink:href" to="javascript:alert(1)"/>'],
  [
    "움직임",
    '<animateTransform attributeName="transform" to="1"/><animateMotion path="M0 0"/><animateColor to="red"/>',
  ],
  [
    "이벤트를 듣는 요소",
    '<handler xmlns="http://www.w3.org/2001/xml-events" type="x">alert(1)</handler>',
  ],
  ["처리 명령과 주석", '<?xml-stylesheet href="https://evil.example/x.css"?><!-- <script> -->'],
  [
    "확장이 있어야 보이는 요소",
    '<g requiredExtensions="http://ns.example/x"><text>안 보이던 글</text></g>',
  ],
  ["SVG 가 모르는 요소", "<evil><text>안 보이던 글</text></evil>"],
  ["편집 프로그램의 요소", '<x:view xmlns:x="http://editor.example/"><x:grid/></x:view>'],
];

it.each(REMOVED)("%s 를 뺀다", async (_, attack) => {
  expect(await sanitizeBody(`${attack}${DOT}`)).toBe(DOT);
  expect(await sanitizeBody(`${DOT}<g>${attack}</g>`)).toBe(`${DOT}<g/>`);
});

it("루트와 자식의 이벤트 속성을 뺀다", async () => {
  const output = await sanitize(
    svg('<circle r="1" onclick="alert(1)" ONBEGIN="alert(1)"/>', ' onload="alert(1)" width="9"'),
  );
  expect(output).toBe(`<svg xmlns="http://www.w3.org/2000/svg" width="9">${DOT}</svg>`);
});

it.each([
  "javascript:alert(1)",
  " java\tscript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "java&#x73;cript:alert(1)",
  "vbscript:x",
  "data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;",
  "data:text/html;base64,PHNjcmlwdD4=",
  "data:image/svg+xml;base64,PHN2Zy8+",
  "data:image/png,&lt;svg onload='x'/>",
  "https://evil.example/",
])("주소 %s 를 어느 요소에도 남기지 않는다", async (address) => {
  const names = ["a", "image", "use", "linearGradient", "feImage", "textPath", "pattern"];
  const used = names.flatMap((name) => [
    `<${name} href="${address}"/>`,
    `<${name} xlink:href="${address}"/>`,
  ]);
  expect(await sanitizeBody(used.join(""))).toBe(
    names.map((name) => `<${name}/>`.repeat(2)).join(""),
  );
});

it("링크는 빼고 링크로 감싼 그림은 남긴다", async () => {
  expect(await sanitizeBody(`<a href="javascript:alert(1)" target="_blank">${DOT}</a>`)).toBe(
    `<a>${DOT}</a>`,
  );
});

it("글로 적은 태그는 글로 남는다", async () => {
  const output = await sanitizeBody("<text>&lt;script&gt; <![CDATA[<b onclick='x'>]]></text>");
  expect(output).toBe("<text>&lt;script&gt; &lt;b onclick='x'&gt;</text>");
  expect(leftovers(await sanitize(svg(output)))).toEqual([]);
});
