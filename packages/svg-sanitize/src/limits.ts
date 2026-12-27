import { attributeOf, childElements, NS, type XmlElement } from "@epub/xml";
import { elementsOf } from "./elements.js";
import { SvgError } from "./error.js";

/** 이미지 하나의 상한(docs/REQUIREMENTS.md §7.2). */
export const MAX_SVG_BYTES = 10_000_000;

/** `<` 와 `=` 의 수. 태그와 속성의 수보다 작지 않아서, 트리를 만들기 전에 메모리를 지킨다. */
const MAX_MARKUP = 200_000;

/** 한 요소의 속성 수. DOM 에서 속성을 지우는 시간이 이 수의 제곱으로 는다. */
const MAX_ATTRIBUTES = 256;

/** 속성값 하나의 글자 수. DOMPurify 가 값마다 빈칸을 하나씩 지운 사본을 만들어 메모리를 많이 쓴다. */
const MAX_VALUE_CHARS = 100_000;

/** 정상 그림에서도 값이 긴 속성. */
const LONG_ATTRIBUTES: ReadonlySet<string> = new Set(["d", "points"]);

/** 문법대로 읽는 CSS 의 글자 수를 모두 더한 것. */
const MAX_CSS_CHARS = 1_000_000;

/** CSS 에서 읽지 못하고 건너뛰는 곳의 수. css-tree 는 오류마다 스택을 떠서 10만 개에 5초가 걸렸다. */
const MAX_CSS_ERRORS = 1000;

/** `<use>` 를 모두 펼쳤을 때의 요소 수. */
const MAX_EXPANDED_ELEMENTS = 200_000;

/** `<use>` 를 따라 들어간 것까지 더한 깊이. 자기를 다시 부르는 `<use>` 도 여기서 걸린다. */
const MAX_EXPANDED_DEPTH = 1000;

/** 그림을 바로 넣은 주소. */
const DATA_ADDRESS = /^\s*data:/iu;
export const isDataAddress = (address: string) => DATA_ADDRESS.test(address);

const MARKUP = /[<=]/gu;

export function assertSize(bytes: Uint8Array) {
  if (bytes.length > MAX_SVG_BYTES) {
    throw new SvgError("too-large");
  }
}

export function assertMarkup(source: string) {
  let count = 0;
  MARKUP.lastIndex = 0;
  while (MARKUP.test(source)) {
    count += 1;
    if (count > MAX_MARKUP) {
      throw new SvgError("too-complex");
    }
  }
}

export function assertAttributes({ attributes }: XmlElement) {
  const hasLongValue = attributes.some(
    ({ name, value }) =>
      value.length > MAX_VALUE_CHARS &&
      !(LONG_ATTRIBUTES.has(name) || (name === "href" && isDataAddress(value))),
  );
  if (attributes.length > MAX_ATTRIBUTES || hasLongValue) {
    throw new SvgError("too-complex");
  }
}

/** 파일 하나에서 CSS 를 읽는 데 쓸 수 있는 양. 넘으면 던진다. */
export interface CssBudget {
  /** 읽을 글마다 읽기 전에 부른다. */
  readonly spend: (css: string) => void;
  readonly countError: () => void;
}

export function cssBudget(): CssBudget {
  let chars = 0;
  let errors = 0;
  return {
    spend: (css) => {
      chars += css.length;
      if (chars > MAX_CSS_CHARS) {
        throw new SvgError("too-complex");
      }
    },
    countError: () => {
      errors += 1;
      if (errors > MAX_CSS_ERRORS) {
        throw new SvgError("too-complex");
      }
    },
  };
}

/** 몇 KB 로 요소 수십억 개를 그리게 하는 겹친 `<use>` 를 막는다. 주소와 `id` 를 정리한 뒤에 부른다. */
export function assertExpansion(root: XmlElement) {
  const byAddress = new Map<string, XmlElement>();
  for (const element of elementsOf(root)) {
    const id = attributeOf(element, "id");
    if (id !== undefined) {
      byAddress.set(`#${id}`, element);
    }
  }
  const sizes = new Map<XmlElement, number>();
  const sizeOf = (element: XmlElement, depth: number): number => {
    const known = sizes.get(element);
    if (known !== undefined) {
      return known;
    }
    if (depth > MAX_EXPANDED_DEPTH) {
      throw new SvgError("too-complex");
    }
    const used =
      element.name === "use"
        ? byAddress.get(
            attributeOf(element, "href") ?? attributeOf(element, "href", NS.xlink) ?? "",
          )
        : undefined;
    let size = 1;
    for (const part of [...childElements(element), ...(used ? [used] : [])]) {
      size += sizeOf(part, depth + 1);
    }
    if (size > MAX_EXPANDED_ELEMENTS) {
      throw new SvgError("too-complex");
    }
    sizes.set(element, size);
    return size;
  };
  sizeOf(root, 1);
}
