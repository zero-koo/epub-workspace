import {
  type CssNode,
  type Declaration,
  find,
  generate,
  ident,
  List,
  parse,
  type Value,
  walk,
} from "css-tree";
import type { CssBudget } from "./limits.js";

/** 문서 안의 주소 `#id` 를 새 주소로 바꾼다. 문서 안에 없는 곳을 가리키면 `undefined` 다. */
export type ResolveLocal = (address: string) => string | undefined;

export interface CssScope {
  readonly resolve: ResolveLocal;
  readonly budget: CssBudget;
}

/** 이것이 없는 값은 아무것도 불러오지 못한다. 이름을 다르게 적으려면 역슬래시가 있어야 한다. */
const MAY_LOAD = /\\|url|image|src|expression/iu;

/** 글자로 적은 주소를 불러오거나 스크립트를 돌리는 함수. 흔한 `url()` 은 css-tree 가 `Url` 로 읽어 따로 본다. */
const LOADING_FUNCTIONS: ReadonlySet<string> = new Set([
  "expression",
  "image",
  "image-set",
  "-webkit-image-set",
  "src",
  "url",
]);

/** 남기는 @규칙. `@import`, `@namespace`, `@font-face` 는 파일 밖의 주소를 적는 자리다. */
const KEPT_AT_RULES: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "keyframes",
  "-webkit-keyframes",
]);

/** EPUB 의 스타일시트에 쓸 수 없는 속성(epubcheck `CSS-001`). */
const FORBIDDEN_PROPERTIES: ReadonlySet<string> = new Set(["direction", "unicode-bidi"]);

/** 불러올 수 없을 때 대신 쓸 색을 `url()` 뒤에 적을 수 있는 속성. */
const PAINTS: ReadonlySet<string> = new Set(["fill", "stroke"]);

/** `<style>` 의 글. 읽을 수 없는 규칙은 버린다. 남기면 epubcheck 오류(`CSS-008`)가 난다. */
export function cleanStylesheet(css: string, scope: CssScope): string {
  const sheet = read(css, "stylesheet", scope);
  walk(sheet, (node, item, list) => {
    if (isDropped(node) || (node.type === "Declaration" && isForbidden(node))) {
      list.remove(item);
      return walk.skip;
    }
    if (node.type === "IdSelector") {
      node.name = scope.resolve(`#${ident.decode(node.name)}`)?.slice(1) ?? node.name;
    } else if (node.type === "Declaration") {
      cleanDeclaration(node, scope.resolve);
    }
  });
  return generate(sheet);
}

/** `style` 속성의 값. */
export function cleanStyleAttribute(css: string, scope: CssScope): string {
  if (!MAY_LOAD.test(css)) {
    return css;
  }
  const declarations = read(css, "declarationList", scope);
  const before = generate(declarations);
  walk(declarations, (node, item, list) => {
    if (isDropped(node)) {
      list.remove(item);
      return walk.skip;
    }
    if (node.type === "Declaration") {
      cleanDeclaration(node, scope.resolve);
    }
  });
  const after = generate(declarations);
  return isUntouched(css, before, after) ? css : after;
}

/** `fill` 처럼 CSS 의 값을 적는 속성. 이름이 `property` 다. */
export function cleanValue(property: string, css: string, scope: CssScope): string {
  if (!MAY_LOAD.test(css)) {
    return css;
  }
  const value = readValue(css, scope);
  if (value?.type !== "Value") {
    return "none";
  }
  const before = generate(value);
  const cleaned = localValue(property, value, scope.resolve);
  // `url(#a)red` 도 옳은 CSS 지만 SVG 의 속성을 간단히 읽는 리더 앱이 있을 수 있어 띄어 쓴다.
  return isUntouched(css, before, generate(cleaned))
    ? css
    : cleaned.children
        .toArray()
        .map((part) => generate(part))
        .join(" ");
}

/** 고칠 것이 없으면 적힌 그대로 둔다. 주석은 css-tree 가 버려 견줄 수 없으므로 있으면 다시 쓴다. */
const isUntouched = (css: string, before: string, after: string) =>
  before === after && !css.includes("/*");

/** 스타일시트에 바로 넣은 글꼴과 그림. 남기지 않을 것이라 읽기 전에 비운다. 몇 MB 인 것도 있다. */
const EMBEDDED = /(?<start>url\(\s*["']?data:)[\w.+/;,=:%-]+/giu;

function read(source: string, context: string, { budget }: CssScope): CssNode {
  const css = source.replaceAll(EMBEDDED, "$<start>");
  budget.spend(css);
  return parse(css, { context, parseCustomProperty: true, onParseError: budget.countError });
}

/** css-tree 는 규칙이나 선언 속의 오류는 건너뛰지만 값 하나를 읽을 때는 던진다. */
function readValue(css: string, scope: CssScope): CssNode | undefined {
  try {
    return read(css, "value", scope);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return;
    }
    throw error;
  }
}

const isRaw = (node: CssNode) => node.type === "Raw";
const hasRaw = (node: CssNode | null) => node !== null && find(node, isRaw) !== null;

/** 목록에서 통째로 빼는 것. `Raw` 는 css-tree 가 문법에 맞지 않아 읽지 못한 글이다. */
function isDropped(node: CssNode): boolean {
  switch (node.type) {
    case "Raw":
    case "CDO":
    case "CDC":
    case "Comment":
      return true;
    case "Atrule":
      return !KEPT_AT_RULES.has(node.name.toLowerCase()) || hasRaw(node.prelude);
    case "Rule":
      return hasRaw(node.prelude);
    case "Declaration":
      return hasRaw(node.value);
    default:
      return false;
  }
}

const isForbidden = ({ property }: Declaration) =>
  FORBIDDEN_PROPERTIES.has(ident.decode(property).toLowerCase());

function cleanDeclaration(declaration: Declaration, resolve: ResolveLocal) {
  if (declaration.value.type === "Value") {
    declaration.value = localValue(declaration.property, declaration.value, resolve);
  }
}

/** 파일 밖을 불러오는 값을 `none` 으로 바꾼다. 브라우저가 불러오지 못했을 때와 같은 모습이다. */
function localValue(property: string, value: Value, resolve: ResolveLocal): Value {
  let isBroken = false;
  walk(value, (node, item, list) => {
    if (node.type === "Url") {
      const address = resolve(node.value);
      if (address !== undefined) {
        node.value = address;
      } else if (PAINTS.has(property.toLowerCase()) && list === value.children) {
        list.remove(item);
      } else {
        isBroken = true;
      }
    } else if (node.type === "Function") {
      isBroken ||= LOADING_FUNCTIONS.has(ident.decode(node.name).toLowerCase());
    } else if (node.type === "Raw") {
      isBroken = true;
    }
  });
  return isBroken || value.children.isEmpty ? none() : value;
}

const none = (): Value => ({
  type: "Value",
  children: new List<CssNode>().appendData({ type: "Identifier", name: "none" }),
});
