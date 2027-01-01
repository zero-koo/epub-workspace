import { attributeOf, childElements, textOf, type XmlElement } from "@epub/xml";
import { resolveHref } from "../href.js";
import { type Archive, type ArchiveFile, readText } from "./archive.js";

/** `body.vertical#top` 처럼 요소 하나를 고르는 조건. */
interface Compound {
  /** 빈 글자면 어느 요소든 맞는다. */
  type: string;
  /** `.vertical` 이나 `#top`. */
  names: readonly string[];
}

/** `writing-mode` 를 정하는 선택자 하나. */
interface ModeRule {
  target: Compound;
  /** `target` 을 감싼 요소의 조건. `body` 를 감싼 것은 `html` 뿐이다. */
  parent: Compound | undefined;
  specificity: number;
  isVertical: boolean;
}

/** 챕터에 남길 서식을 정하는 선택자 하나. `target` 은 `p`, `.center`, `p.center` 가운데 하나다. */
interface TextRule {
  target: string;
  property: TextProperty;
  value: string;
}

const TEXT_PROPERTIES = ["text-align", "vertical-align"] as const;
type TextProperty = (typeof TEXT_PROPERTIES)[number];

interface Stylesheet {
  imports: ReadonlySet<ArchiveFile>;
  modes: readonly ModeRule[];
  texts: readonly TextRule[];
}

/** 한 챕터에서 볼 스타일시트와 규칙의 수. 실제 책에는 몇 개뿐이고, 없으면 챕터 수와 곱해져 시간이 끝없이 는다. */
const MAX_SHEETS = 50;
const MAX_RULES = 200;
const MAX_TEXT_RULES = 1000;
/** 요소 하나를 고르는 데 쓴 클래스와 아이디의 수. 더 많으면 규칙을 보지 않는다. */
const MAX_NAMES = 20;

const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/gu;
const STRING = /"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?/gu;
const IMPORT = /@import\s+(?:url\(\s*)?["']?(?<href>[^"')\s;]+)["')\s]*(?<media>[^;]*)/giu;
const WRITING_MODE = /(?:^|;)\s*(?:-(?:webkit|epub|ms)-)?writing-mode\s*:\s*(?<value>[a-z-]+)/giu;
const TEXT_STYLE =
  /(?:^|;)\s*(?<property>text-align|vertical-align)\s*:\s*(?<value>[a-z-]+)(?=\s*(?:[;!]|$))/giu;
const VERTICAL = /^(?:vertical|sideways|tb)/iu;
const TEXT_TARGET = /^(?:[a-z][a-z\d]*)?(?:\.[^\s.#:[\]()*>+~]+)?$/iu;
const COMBINATOR = /[\s>]+/u;
const COMPOUND = /^(?<type>\*|:root|[a-z]+)?(?<names>(?:[.#][^.#:[\]()*]+)*)$/iu;
const NAME = /[.#][^.#]+/gu;
const SPACE = /\s+/u;
/** 화면이 아닌 매체. `amzn-` 은 Kindle 만 읽는다. */
const OFF_SCREEN = /^\s*(?:not\s+(?:all|screen)|(?:only\s+)?(?:print|speech|aural|amzn-))/iu;
const MEDIA_RULE = /^@media\b/iu;

/** 책의 스타일시트에서 챕터를 읽는 데 필요한 것만 읽는다. */
export class Stylesheets {
  readonly #archive: Archive;
  readonly #sheets = new Map<ArchiveFile, Stylesheet>();

  constructor(archive: Archive) {
    this.#archive = archive;
  }

  /**
   * 챕터의 본문이 세로쓰기인지 본다. `body` 나 `html` 에 걸린 `writing-mode` 만 센다.
   *
   * 글자만 찾으면 안 된다. 일본의 표준 견본은 가로쓰기 책에도 세로쓰기 규칙을 넣어 두고 `html` 의 클래스로 고른다.
   */
  isVertical(html: XmlElement, path: string): boolean {
    const rules = this.#sheetsOf(html, path)
      .flatMap(({ modes }) => modes)
      .slice(-MAX_RULES);
    const body = childElements(html).find(({ name }) => name === "body");
    return (body && modeOf(body, html, rules)) ?? modeOf(html, undefined, rules) ?? false;
  }

  /** 챕터의 요소에 걸린 정렬과 첨자를 CSS 선언으로 준다(`readChapter` 의 `styleOf`). */
  textStyles(html: XmlElement, path: string): (element: XmlElement) => string {
    const rules = this.#sheetsOf(html, path)
      .flatMap(({ texts }) => texts)
      .slice(-MAX_TEXT_RULES);
    return textStylesOf(rules);
  }

  /** 챕터에 걸리는 스타일시트. 뒤의 것이 이긴다. */
  #sheetsOf(html: XmlElement, path: string): readonly Stylesheet[] {
    const visited = new Set<ArchiveFile>();
    const sheets: Stylesheet[] = [];
    const add = (sheet: Stylesheet) => {
      for (const file of sheet.imports) {
        follow(file);
      }
      sheets.push(sheet);
    };
    const follow = (file: ArchiveFile | undefined) => {
      if (file && !visited.has(file) && visited.size < MAX_SHEETS) {
        visited.add(file);
        add(this.#sheetOf(file));
      }
    };
    const head = childElements(html).find(({ name }) => name === "head");
    for (const element of head ? childElements(head) : []) {
      if (isOnScreen(attributeOf(element, "media") ?? "")) {
        if (element.name === "style") {
          add(this.#parse(textOf(element), path));
        } else if (isStylesheet(element)) {
          follow(this.#find(path, attributeOf(element, "href") ?? ""));
        }
      }
    }
    return sheets;
  }

  #sheetOf(file: ArchiveFile): Stylesheet {
    const known = this.#sheets.get(file);
    if (known) {
      return known;
    }
    const sheet = this.#parse(readText(file)?.text ?? "", file.path);
    this.#sheets.set(file, sheet);
    return sheet;
  }

  /** `@import` 의 주소는 여기서 한 번만 푼다. 챕터마다 풀면 긴 주소가 챕터 수와 곱해진다. */
  #parse(source: string, path: string): Stylesheet {
    const css = source.replaceAll(COMMENT, " ");
    const imports = Array.from(css.matchAll(IMPORT), ({ groups }) => groups)
      .filter((groups) => isOnScreen(groups?.media ?? ""))
      .slice(0, MAX_SHEETS)
      .map((groups) => this.#find(path, groups?.href ?? ""))
      .filter((file) => file !== undefined);
    return { imports: new Set(imports), ...parseRules(css.replaceAll(STRING, "")) };
  }

  #find(from: string, href: string): ArchiveFile | undefined {
    const target = resolveHref(from, href);
    return target.kind === "file" ? this.#archive.find(target.path) : undefined;
  }
}

/** `alternate stylesheet` 은 독자가 고를 때만 걸린다. 세로쓰기 책이 가로용을 이렇게 함께 넣는다. */
function isStylesheet(element: XmlElement): boolean {
  const rel = (attributeOf(element, "rel") ?? "").toLowerCase().split(SPACE);
  return element.name === "link" && rel.includes("stylesheet") && !rel.includes("alternate");
}

const isOnScreen = (media: string) => media.split(",").some((query) => !OFF_SCREEN.test(query));

/** `writing-mode` 가 정해지지 않았으면 `undefined` 다. 구체적인 선택자가 이기고, 같으면 뒤에 적은 것이 이긴다. */
function modeOf(
  element: XmlElement,
  parent: XmlElement | undefined,
  rules: readonly ModeRule[],
): boolean | undefined {
  const inline = writingModeIn(attributeOf(element, "style") ?? "");
  if (inline !== undefined) {
    return inline;
  }
  const isTarget = matcherOf(element);
  const isParent = parent && matcherOf(parent);
  let winner: ModeRule | undefined;
  for (const rule of rules) {
    const isMatch =
      isTarget(rule.target) && (rule.parent === undefined || isParent?.(rule.parent) === true);
    if (isMatch && rule.specificity >= (winner?.specificity ?? 0)) {
      winner = rule;
    }
  }
  return winner?.isVertical;
}

function matcherOf(element: XmlElement): (compound: Compound) => boolean {
  const names = new Set([
    ...(attributeOf(element, "class") ?? "").split(SPACE).map((name) => `.${name}`),
    `#${attributeOf(element, "id")}`,
  ]);
  return (compound) =>
    (compound.type === "" || compound.type === element.name) &&
    compound.names.every((name) => names.has(name));
}

const writingModeIn = (declarations: string): boolean | undefined => {
  const value = Array.from(declarations.matchAll(WRITING_MODE)).at(-1)?.groups?.value;
  return value === undefined ? undefined : VERTICAL.test(value);
};

/** 화면에 걸리는 규칙. 매체의 종류만 보고 `@media` 의 나머지 조건과 `!important` 는 따지지 않는다. */
function parseRules(css: string): Pick<Stylesheet, "modes" | "texts"> {
  const modes: ModeRule[] = [];
  const texts: TextRule[] = [];
  /** 열린 블록마다 화면에 걸리는가. */
  const blocks: boolean[] = [];
  // 정규식 하나로 규칙을 찾으면 괄호 없는 긴 글에서 시간이 제곱으로 는다.
  for (const chunk of css.split("}")) {
    const preludes = chunk.split("{");
    const declarations = preludes.pop() ?? "";
    let selectors = "";
    for (const prelude of preludes) {
      selectors = prelude.slice(prelude.lastIndexOf(";") + 1).trim();
      const isHidden = MEDIA_RULE.test(selectors) && !isOnScreen(selectors.replace(MEDIA_RULE, ""));
      blocks.push(blocks.at(-1) !== false && !isHidden);
    }
    if (blocks.pop() !== true) {
      continue;
    }
    const isVertical = writingModeIn(declarations);
    if (isVertical !== undefined) {
      const parsed = selectors.split(",").map((selector) => parseSelector(selector, isVertical));
      modes.push(...parsed.filter((rule) => rule !== undefined).slice(-MAX_RULES));
    }
    const styles = textStylesIn(declarations);
    if (styles.length > 0) {
      const targets = selectors
        .split(",", MAX_TEXT_RULES)
        .map((selector) => selector.trim())
        .filter((selector) => selector !== "" && TEXT_TARGET.test(selector));
      texts.push(...targets.flatMap((target) => styles.map((style) => ({ target, ...style }))));
    }
  }
  return { modes: modes.slice(-MAX_RULES), texts: texts.slice(-MAX_TEXT_RULES) };
}

/**
 * 왼쪽과 양쪽은 정하지 않은 것으로 읽는다. 스타일시트에서는 거의 언제나 본문 전체의 모양이라, 그대로 읽으면 모든 문단이 정렬을
 * 정한 문단이 되어 독자가 리더 앱에서 고른 것을 막는다. 감싼 요소의 가운데 정렬을 되돌리는 뜻은 `start` 로 남는다.
 */
const BODY_ALIGN = /^(?:left|justify)$/iu;

/** 속성마다 마지막 선언. */
function textStylesIn(declarations: string): Pick<TextRule, "property" | "value">[] {
  const styles = new Map<TextProperty, string>();
  for (const { groups } of declarations.matchAll(TEXT_STYLE)) {
    const property = groups?.property?.toLowerCase() as TextProperty;
    const value = groups?.value ?? "";
    styles.set(property, property === "text-align" ? value.replace(BODY_ALIGN, "start") : value);
  }
  return Array.from(styles, ([property, value]) => ({ property, value }));
}

/** 선택자의 꼴이 셋뿐이라 요소마다 모든 규칙을 보지 않고 걸릴 수 있는 것만 찾는다. */
function textStylesOf(rules: readonly TextRule[]): (element: XmlElement) => string {
  const winners = new Map<string, { value: string; rank: number }>();
  for (const [order, { target, property, value }] of rules.entries()) {
    const [type = "", name] = target.split(".");
    const specificity = (name === undefined ? 0 : 2) + (type === "" ? 0 : 1);
    winners.set(`${property} ${type.toLowerCase()}${name === undefined ? "" : `.${name}`}`, {
      value,
      rank: specificity * MAX_TEXT_RULES + order,
    });
  }
  return (element) => {
    if (winners.size === 0) {
      return "";
    }
    const names = (attributeOf(element, "class") ?? "").split(SPACE);
    const targets = [
      element.name,
      ...names.flatMap((name) => [`.${name}`, `${element.name}.${name}`]),
    ];
    return TEXT_PROPERTIES.map((property) => {
      let winner: { value: string; rank: number } | undefined;
      for (const target of targets) {
        const rule = winners.get(`${property} ${target}`);
        if (rule !== undefined && rule.rank >= (winner?.rank ?? 0)) {
          winner = rule;
        }
      }
      return winner === undefined ? "" : `${property}: ${winner.value};`;
    }).join("");
  };
}

/** `html` 이나 `body` 에 걸릴 수 없거나, 걸리는지 알 수 없는 선택자면 `undefined` 다. */
function parseSelector(selector: string, isVertical: boolean): ModeRule | undefined {
  const [last = "", above, ...rest] = selector.trim().split(COMBINATOR).reverse();
  const target = parseCompound(last);
  const parent = above === undefined ? undefined : parseCompound(above);
  if (target === undefined || (above !== undefined && parent === undefined) || rest.length > 0) {
    return;
  }
  return {
    target,
    parent,
    specificity: specificityOf(target) + (parent ? specificityOf(parent) : 0),
    isVertical,
  };
}

function parseCompound(source: string): Compound | undefined {
  const { type = "", names: written = "" } = COMPOUND.exec(source)?.groups ?? {};
  const names = written.match(NAME) ?? [];
  if ((type === "" && written === "") || names.length > MAX_NAMES) {
    return;
  }
  return { type: type === "*" ? "" : type.toLowerCase().replace(":root", "html"), names };
}

/** 아이디, 클래스, 요소 이름의 차례로 무겁다. 이름의 수에 상한이 있어 자리가 넘치지 않는다. */
const specificityOf = ({ type, names }: Compound): number =>
  names.reduce((sum, name) => sum + (name.startsWith("#") ? 10_000 : 100), type === "" ? 0 : 1);
