import { type Arbitrary, array, assert, constantFrom, letrec, property, tuple } from "fast-check";
import { expect, it } from "vitest";
import { leftovers, sanitize, svg } from "./support.js";

const ID = constantFrom("a", "b", "a:b", "1", "title", "가", "id-1", "", " x ");
const ADDRESS = constantFrom(
  "#a",
  "#a:b",
  " #b ",
  "#%EA%B0%80",
  "#none",
  "x.svg#a",
  "https://evil.example/",
  "javascript:alert(1)",
  "data:image/png;base64,iVBORw0KGgo=",
  "data:text/html,x",
  "data:text/html;base64,PHNjcmlwdD4=",
);
const URL_FUNCTION = tuple(
  constantFrom(
    "url(",
    "URL(",
    String.raw`u\72l(`,
    "url('",
    'url("',
    "url( ",
    "image-set('",
    "src('",
    "var(--x,url(",
    String.raw`\75 rl("`,
    "url(#a) url(",
  ),
  ADDRESS,
  constantFrom(")", "')", '")', " )", "", "))", "a)", "\n)"),
).map((parts) => parts.join(""));
const VALUE = tuple(URL_FUNCTION, constantFrom("", " red", " none", ",auto", "/**/", "}", ";")).map(
  (parts) => parts.join(""),
);
const CSS = array(
  tuple(
    constantFrom(
      "a",
      "@keyframes x url(https://evil.example/)",
      "@supports f(url(x))",
      "@media",
      "#a",
      String.raw`#a\:b`,
      "@media x{b",
      "@import ",
      "@font-face",
      "}",
      "<!--",
      "&",
    ),
    constantFrom("{fill:", "{--x:", "{x;mask:", "{b{fill:", "", ";"),
    VALUE,
    constantFrom("}", "}}", "", ";"),
  ).map((parts) => parts.join("")),
  { maxLength: 4 },
).map((rules) => rules.join(""));

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const attribute = (name: string, value: Arbitrary<string>) =>
  value.map((text) => [name, escaped(text)] as const);
const ATTRIBUTES = array(
  constantFrom("id", "href", "xlink:href", "fill", "mask", "style", "onload").chain((name) => {
    if (name === "id") {
      return attribute(name, ID);
    }
    if (name.endsWith("href")) {
      return attribute(name, ADDRESS);
    }
    return attribute(name, name === "style" ? VALUE.map((value) => `fill:${value};x`) : VALUE);
  }),
  { maxLength: 4 },
).map((entries) => [...new Map(entries)].map(([name, value]) => ` ${name}="${value}"`).join(""));

const { element } = letrec<{ element: string }>((tie) => ({
  element: tuple(
    constantFrom(
      "g",
      "use",
      "image",
      "a",
      "script",
      "foreignObject",
      "animate",
      "linearGradient",
      "style",
    ),
    ATTRIBUTES,
    CSS,
    array(tie("element"), { maxLength: 3, depthIdentifier: "svg" }),
  ).map(([name, attributes, css, children]) =>
    name === "style"
      ? `<style${attributes}>${escaped(css)}</style>`
      : `<${name}${attributes}>${children.join("")}</${name}>`,
  ),
}));

/** 정화한 글. 자기를 부르는 `<use>` 라 거절했으면 `undefined` 다. */
async function sanitizeUnlessLoop(source: string): Promise<string | undefined> {
  try {
    return await sanitize(source);
  } catch (error) {
    if ((error as { code?: unknown }).code === "too-complex") {
      return;
    }
    throw error;
  }
}

it("무엇을 넣어도 위험한 것이 남지 않고, 다시 정화해도 같다", async () => {
  let checked = 0;
  await assert(
    property(array(element, { minLength: 1, maxLength: 5 }), async (elements) => {
      const output = await sanitizeUnlessLoop(svg(elements.join("")));
      if (output === undefined) {
        return;
      }
      checked += 1;
      expect(leftovers(output)).toEqual([]);
      expect(output).not.toMatch(/evil|javascript|text\/html/u);
      expect(await sanitize(output)).toBe(output);
    }),
    { numRuns: 3000 },
  );
  expect(checked).toBeGreaterThan(2000);
});

const TOKEN = constantFrom(
  "url(#a)",
  "url(x)",
  "red",
  String.raw`\B9D1`,
  String.raw`\C740 `,
  String.raw`\;`,
  "'/*'",
  '"',
  "'",
  "url(#none)",
  "https://evil.example/",
  String.raw`\75 rl(//evil.example/)`,
  String.raw`url\(https\:\/\/evil\.example\)`,
  "https:",
  "[x=",
  "]",
  "/**/",
  "--x",
  "+",
  ",",
  ";",
  ":",
  " ",
  "fill:",
  "f(",
  ")",
  "{",
  "}",
  "@media",
  "!",
);
const LOOSE_CSS = array(TOKEN, { maxLength: 8 }).map((tokens) => escaped(tokens.join("")));

it("따옴표와 이스케이프와 주석을 섞은 CSS 에도 주소가 남지 않고, 다시 정화하면 같다", async () => {
  await assert(
    property(LOOSE_CSS, LOOSE_CSS, async (value, css) => {
      const output = await sanitize(
        svg(
          `<g id="a" fill="${value}" font-family="${value}" style="fill:${value}"/><style>a{fill:${css}}</style><style>${css}</style>`,
        ),
      );
      expect(leftovers(output)).toEqual([]);
      expect(output).not.toMatch(/evil/u);
      expect(await sanitize(output)).toBe(output);
    }),
    { numRuns: 3000 },
  );
});
