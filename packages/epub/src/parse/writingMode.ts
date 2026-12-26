import { attributeOf, childElements, textOf, type XmlElement } from "@epub/xml";
import { resolveHref } from "../href.js";
import { type Archive, type ArchiveFile, readText } from "./archive.js";

/** `writing-mode` 를 정하는 선택자 하나. 마지막 요소만 본다. */
interface Rule {
  /** 빈 글자면 어느 요소든 맞는다. */
  type: string;
  /** `.vertical` 이나 `#top`. */
  names: readonly string[];
  isVertical: boolean;
}

interface Stylesheet {
  imports: readonly string[];
  rules: readonly Rule[];
}

/** 한 챕터에서 볼 스타일시트와 규칙의 수. 실제 책에는 몇 개뿐이고, 없으면 챕터 수와 곱해져 시간이 끝없이 는다. */
const MAX_SHEETS = 50;
const MAX_RULES = 200;

const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/gu;
const STRING = /"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?/gu;
const IMPORT = /@import\s+(?:url\(\s*)?["']?(?<href>[^"')\s;]+)/giu;
const WRITING_MODE = /(?:^|;)\s*(?:-(?:webkit|epub|ms)-)?writing-mode\s*:\s*(?<value>[a-z-]+)/giu;
const VERTICAL = /^(?:vertical|sideways|tb)/iu;
const RULE_START = /[{;]/u;
const COMBINATOR = /[\s>+~]+/u;
const COMPOUND = /^(?<type>\*|:root|[a-z]+)?(?<names>(?:[.#][^.#:[\]()*]+)*)$/iu;
const NAME = /[.#][^.#]+/gu;
const SPACE = /\s+/u;

/**
 * 챕터의 본문이 세로쓰기인지 본다. `body` 나 `html` 에 걸린 `writing-mode` 만 센다.
 *
 * 글자만 찾으면 안 된다. 일본의 표준 견본은 가로쓰기 책에도 세로쓰기 규칙을 넣어 두고 `html` 의 클래스로 고른다.
 */
export class WritingModes {
  readonly #archive: Archive;
  readonly #sheets = new Map<ArchiveFile, Stylesheet>();

  constructor(archive: Archive) {
    this.#archive = archive;
  }

  isVertical(html: XmlElement, path: string): boolean {
    const rules = this.#rulesOf(html, path);
    const body = childElements(html).find(({ name }) => name === "body");
    return (body && modeOf(body, rules)) ?? modeOf(html, rules) ?? false;
  }

  #rulesOf(html: XmlElement, path: string): readonly Rule[] {
    const visited = new Set<ArchiveFile>();
    const rules: Rule[] = [];
    const add = (sheet: Stylesheet, from: string) => {
      for (const href of sheet.imports) {
        follow(from, href);
      }
      for (const rule of sheet.rules) {
        rules.push(rule);
      }
    };
    const follow = (from: string, href: string) => {
      const target = resolveHref(from, href);
      const file = target.kind === "file" ? this.#archive.find(target.path) : undefined;
      if (file && !visited.has(file) && visited.size < MAX_SHEETS) {
        visited.add(file);
        add(this.#sheetOf(file), file.path);
      }
    };
    const head = childElements(html).find(({ name }) => name === "head");
    for (const element of head ? childElements(head) : []) {
      if (element.name === "style") {
        add(parseStylesheet(textOf(element)), path);
      } else if (isStylesheet(element)) {
        follow(path, attributeOf(element, "href") ?? "");
      }
    }
    return rules.slice(-MAX_RULES);
  }

  #sheetOf(file: ArchiveFile): Stylesheet {
    const known = this.#sheets.get(file);
    if (known) {
      return known;
    }
    const sheet = parseStylesheet(readText(file)?.text ?? "");
    this.#sheets.set(file, sheet);
    return sheet;
  }
}

/** `alternate stylesheet` 은 독자가 고를 때만 걸린다. 세로쓰기 책이 가로용을 이렇게 함께 넣는다. */
function isStylesheet(element: XmlElement): boolean {
  const rel = (attributeOf(element, "rel") ?? "").toLowerCase().split(SPACE);
  return element.name === "link" && rel.includes("stylesheet") && !rel.includes("alternate");
}

/** `writing-mode` 가 정해지지 않았으면 `undefined` 다. 선택자의 구체성은 따지지 않고 뒤에 적은 것이 이긴다. */
function modeOf(element: XmlElement, rules: readonly Rule[]): boolean | undefined {
  const inline = writingModeIn(attributeOf(element, "style") ?? "");
  if (inline !== undefined) {
    return inline;
  }
  const names = new Set([
    ...(attributeOf(element, "class") ?? "").split(SPACE).map((name) => `.${name}`),
    `#${attributeOf(element, "id")}`,
  ]);
  return rules.findLast(
    (rule) =>
      (rule.type === "" || rule.type === element.name) &&
      rule.names.every((name) => names.has(name)),
  )?.isVertical;
}

const writingModeIn = (declarations: string): boolean | undefined => {
  const value = Array.from(declarations.matchAll(WRITING_MODE)).at(-1)?.groups?.value;
  return value === undefined ? undefined : VERTICAL.test(value);
};

/** `@media` 안의 규칙도 언제나 걸리는 것으로 본다. */
function parseStylesheet(source: string): Stylesheet {
  const css = source.replaceAll(COMMENT, " ");
  const rules: Rule[] = [];
  // 정규식 하나로 규칙을 찾으면 괄호 없는 긴 글에서 시간이 제곱으로 는다.
  for (const chunk of css.replaceAll(STRING, "").split("}")) {
    const open = chunk.lastIndexOf("{");
    const isVertical = writingModeIn(chunk.slice(open + 1));
    if (open !== -1 && isVertical !== undefined) {
      const selectors = chunk.slice(0, open).split(RULE_START).at(-1) ?? "";
      for (const selector of selectors.split(",")) {
        const rule = parseSelector(selector, isVertical);
        if (rule !== undefined) {
          rules.push(rule);
        }
      }
    }
  }
  return {
    imports: Array.from(css.matchAll(IMPORT), ({ groups }) => groups?.href ?? "").slice(
      0,
      MAX_SHEETS,
    ),
    rules: rules.slice(-MAX_RULES),
  };
}

function parseSelector(selector: string, isVertical: boolean): Rule | undefined {
  const compound = selector.trim().split(COMBINATOR).at(-1) ?? "";
  const { type = "", names = "" } = COMPOUND.exec(compound)?.groups ?? {};
  if (type === "" && names === "") {
    return;
  }
  return {
    type: type === "*" ? "" : type.toLowerCase().replace(":root", "html"),
    names: names.match(NAME) ?? [],
    isVertical,
  };
}
