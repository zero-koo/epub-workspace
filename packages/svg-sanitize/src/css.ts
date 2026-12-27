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
  /** 이미 바꾼 주소를 다시 볼 때 쓴다. 정화한 문서에 없는 주소면 `undefined` 다. */
  readonly resolveAgain: ResolveLocal;
  readonly budget: CssBudget;
}

/**
 * 주소를 불러오거나 스크립트를 돌리는 함수, 그리고 주소로 읽힐 글자.
 *
 * 문자열이나 이름 속의 주소는 CSS 로는 불러오지 않지만, CSS 를 간단히 읽는 리더 앱은 다르게 읽을 수 있어 남기지 않는다.
 * `.data:hover` 같은 선택자가 걸리지 않게 `data:` 와 `file:` 은 뒤까지 본다.
 */
const ADDRESS_TEXT =
  /(?:url|src|image|image-set|expression)\(|[/\\]{2}|https?:|(?:java|vb)script:|(?:file|ftp):\/|data:\s*(?:\w+\/|[,;])|@import/iu;

/** 이것이 없는 값은 아무것도 불러오지 못한다. 이름을 다르게 적으려면 역슬래시가 있어야 하고, 주석은 글자를 쪼갠다. */
const mayLoad = (css: string) => css.includes("\\") || css.includes("/*") || ADDRESS_TEXT.test(css);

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

/**
 * 남기는 선언의 이름. css-tree 는 `*zoom` 같은 옛 편법도 읽지만 epubcheck 는 오류(`CSS-008`)로 본다.
 * `https:/evil.example` 처럼 주소의 앞부분이 이름이 되는 것도 뺀다.
 */
const PROPERTY = /^(?!(?:https?|javascript|vbscript|file|ftp|data)$)-{0,2}[a-z_][\w-]*$/iu;

/** `@media` 와 `@supports` 의 조건, `@keyframes` 의 이름에 쓰는 글자. 따옴표와 `#` 이 없어 주소를 적을 수 없다. */
const PLAIN_PRELUDE = /^[\w\s():.,<>=/%*+-]+$/u;

const COMBINATORS: ReadonlySet<string> = new Set([" ", ">", "+", "~"]);

/** `<style>` 의 글. 읽을 수 없는 규칙은 버린다. 남기면 epubcheck 오류(`CSS-008`)가 난다. */
export const cleanStylesheet = (css: string, scope: CssScope): string =>
  settle(css, scope, rewriteStylesheet) ?? "";

/** `style` 속성의 값. */
export const cleanStyleAttribute = (css: string, scope: CssScope): string | undefined =>
  mayLoad(css) ? settle(css, scope, rewriteStyleAttribute) : css;

/** `fill` 처럼 CSS 의 값을 적는 속성. 이름이 `property` 다. 읽을 수 없으면 브라우저처럼 없는 것으로 보고 `undefined` 를 준다. */
export const cleanValue = (property: string, css: string, scope: CssScope): string | undefined =>
  mayLoad(css) ? settle(css, scope, (value, pass) => rewriteValue(property, value, pass)) : css;

/** 한 번 고쳐 쓰는 데 쓰는 것. */
interface Pass {
  readonly resolve: ResolveLocal;
  readonly countError: () => void;
}

type Rewrite = (css: string, pass: Pass) => string | undefined;

/** 보통 두 번이면 그대로다. */
const MAX_PASSES = 8;

/**
 * 더 바뀌지 않을 때까지 고쳐 쓴다. css-tree 가 쓴 글을 다시 읽으면 빈칸이나 이스케이프 때문에 다르게 읽히는 일이 있다.
 * 끝내 바뀌면 무엇으로 읽힐지 알 수 없으므로 버린다.
 */
function settle(source: string, scope: CssScope, rewrite: Rewrite): string | undefined {
  const { countError, spend } = scope.budget;
  let css = source.replaceAll(CSS_DATA, "$<start>");
  spend(css);
  let { resolve } = scope;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const next = rewrite(css, { resolve, countError });
    if (next === undefined || (next === css && pass > 0)) {
      return next;
    }
    css = next;
    resolve = scope.resolveAgain;
  }
}

function rewriteStylesheet(css: string, { resolve, countError }: Pass): string {
  const sheet = read(css, "stylesheet", countError);
  walk(sheet, function visit(node, item, list) {
    const isNested = this.rule !== null && (node.type === "Rule" || node.type === "Atrule");
    if (isNested || isDropped(node) || (node.type === "Declaration" && isForbidden(node))) {
      list.remove(item);
      return walk.skip;
    }
    if (node.type === "IdSelector") {
      node.name = resolve(`#${ident.decode(node.name)}`)?.slice(1) ?? node.name;
    } else if (node.type === "Declaration") {
      cleanDeclaration(node, resolve);
    }
  });
  return generate(sheet);
}

function rewriteStyleAttribute(css: string, { resolve, countError }: Pass): string {
  const declarations = read(css, "declarationList", countError);
  const before = generate(declarations);
  walk(declarations, (node, item, list) => {
    if (isDropped(node) || node.type === "Atrule" || node.type === "Rule") {
      list.remove(item);
      return walk.skip;
    }
    if (node.type === "Declaration") {
      cleanDeclaration(node, resolve);
    }
  });
  const after = generate(declarations);
  return (isUntouched(css, before, after) ? css : after).trim();
}

function rewriteValue(
  property: string,
  css: string,
  { resolve, countError }: Pass,
): string | undefined {
  const value = readValue(css, countError);
  if (value?.type !== "Value") {
    return;
  }
  const before = generate(value);
  const after = generate(localValue(property, value, resolve));
  const url = ONE_ADDRESS.has(property) ? LONG_ADDRESS.exec(after)?.groups?.url : undefined;
  if (url !== undefined) {
    // `clip-path` 는 주소 뒤에 다른 것을 적을 수 없어 브라우저가 무시한다.
    return PAINTS.has(property) ? url : undefined;
  }
  // `url(#a)red` 도 옳은 CSS 지만 SVG 의 속성을 간단히 읽는 리더 앱이 있을 수 있어 띄어 쓴다.
  return (isUntouched(css, before, after) ? css : after.replaceAll(TIGHT_URL, "$& ")).trim();
}

/** epubcheck 가 값 전체를 주소 하나로 보는 속성. */
const ONE_ADDRESS: ReadonlySet<string> = new Set([...PAINTS, "clip-path"]);

/** epubcheck 는 `url(#a) rgb(0,0,0)` 를 통째로 주소로 읽어 `RSC-012` 오류를 낸다. 가리키는 곳이 있으므로 뒤의 색은 쓰이지 않는다. */
const LONG_ADDRESS = /^(?<url>url\(#[\w.-]+\)).+\)$/su;

const TIGHT_URL = /url\(#[\w.-]+\)(?=[^\s,;)])/gu;

/** 고칠 것이 없으면 적힌 그대로 둔다. 주석은 css-tree 가 버려 견줄 수 없으므로 있으면 다시 쓴다. */
const isUntouched = (css: string, before: string, after: string) =>
  before === after && !css.includes("/*");

/** 스타일시트에 바로 넣은 글꼴과 그림. 남기지 않을 것이라 읽기 전에 비운다. 몇 MB 인 것도 있다. */
const CSS_DATA = /(?<start>url\(\s*["']?data:)[\w.+/;,=:%-]+/giu;

function read(css: string, context: string, onParseError: () => void): CssNode {
  clearTokens(css.length);
  return parse(css, { context, parseCustomProperty: true, onParseError });
}

/**
 * css-tree 3.2.1 은 앞서 읽은 글의 토큰을 지우지 않고 `토큰[글의 길이]` 를 읽는다. 앞 글에 따라 다르게 읽거나 영원히 돈다.
 * 한 글자짜리 토큰을 그 길이만큼 읽히면 그 자리에 끝 표시가 적힌다.
 */
const clearTokens = (length: number) => parse(";".repeat(length), { context: "declarationList" });

/** css-tree 는 규칙이나 선언 속의 오류는 건너뛰지만 값 하나를 읽을 때는 던진다. */
function readValue(css: string, countError: () => void): CssNode | undefined {
  try {
    return read(css, "value", countError);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return;
    }
    throw error;
  }
}

const isRaw = (node: CssNode) => node.type === "Raw";
const hasRaw = (node: CssNode) => find(node, isRaw) !== null;

/** 목록에서 통째로 빼는 것. `Raw` 는 css-tree 가 문법에 맞지 않아 읽지 못한 글이다. */
function isDropped(node: CssNode): boolean {
  switch (node.type) {
    case "Raw":
    case "CDO":
    case "CDC":
    case "Comment":
      return true;
    case "Atrule":
      return !(node.block && KEPT_AT_RULES.has(node.name.toLowerCase()) && isPlain(node.prelude));
    case "Rule":
      return find(node.prelude, isUnreadableSelector) !== null || mentionsAddress(node.prelude);
    case "Declaration":
      // `!important` 가 아닌 `!글자` 는 문자열로 온다. 브라우저도 이런 선언을 버린다.
      return (
        !PROPERTY.test(node.property) || typeof node.important === "string" || hasRaw(node.value)
      );
    default:
      return false;
  }
}

function isPlain(prelude: CssNode | null): boolean {
  if (!prelude || hasRaw(prelude)) {
    return false;
  }
  const text = generate(prelude);
  return PLAIN_PRELUDE.test(text) && !ADDRESS_TEXT.test(text);
}

/** css-tree 는 읽지만 epubcheck 는 오류로 보는 선택자까지 가린다. */
function isUnreadableSelector(node: CssNode): boolean {
  switch (node.type) {
    case "Raw":
    case "NestingSelector":
      return true;
    case "Combinator":
      return !COMBINATORS.has(node.name);
    case "AttributeSelector":
      return node.flags !== null;
    case "Nth":
      return node.selector !== null;
    case "PseudoClassSelector":
    case "PseudoElementSelector":
      return node.children?.isEmpty === true;
    case "SelectorList":
      return node.children.isEmpty;
    case "Selector":
      return !isWellPlaced(node.children.toArray());
    default:
      return false;
  }
}

/** `>` 같은 결합자는 두 선택자 사이에만, `@keyframes` 의 `50%` 는 혼자만 있어야 한다. */
const isWellPlaced = (parts: readonly CssNode[]) =>
  parts.length > 0 &&
  parts.every(({ type }, at) =>
    type === "Combinator"
      ? [parts[at - 1], parts[at + 1]].every((near) => near && near.type !== "Combinator")
      : type !== "Percentage" || parts.length === 1,
  );

/** `Url` 노드의 주소는 따로 바꾸므로 빼고, 문자열과 이름의 이스케이프를 풀어서 본다. */
const mentionsAddress = (node: CssNode) =>
  ADDRESS_TEXT.test(
    ident.decode(
      generate(node, {
        decorator: (handlers) => ({
          ...handlers,
          node: (part) => {
            if (part.type !== "Url") {
              handlers.node(part);
            }
          },
        }),
      }),
    ),
  );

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
    } else if (node.type === "Raw") {
      isBroken = true;
    }
  });
  return isBroken || value.children.isEmpty || mentionsAddress(value) ? none() : value;
}

const none = (): Value => ({
  type: "Value",
  children: new List<CssNode>().appendData({ type: "Identifier", name: "none" }),
});
