import { attributeOf, textOf, type XmlAttribute, type XmlElement, type XmlNode } from "@epub/xml";
import { cleanStyleAttribute, cleanStylesheet, cleanValue, type ResolveLocal } from "./css.js";
import { elementsOf } from "./elements.js";
import { cssBudget } from "./limits.js";

/** 어디서나 `id` 로 쓸 수 있고 주소에 그대로 적을 수 있는 이름. */
const SAFE_ID = /^[A-Za-z_][\w.-]*$/u;

/** 바꾼 `id` 의 모양. */
const NEW_NAME = /id-\d+/gu;

const SPACES = /\s+/gu;
const DATA_ADDRESS = /^data:[^,]*;base64,(?<base64>[A-Za-z0-9+/=\s]*)$/iu;

/** 래스터 형식마다 base64 로 적은 파일이 시작하는 글자. */
const RASTERS: readonly (readonly [mediaType: string, start: RegExp])[] = [
  ["image/png", /^iVBORw0KGgo/u],
  ["image/jpeg", /^\/9j\//u],
  ["image/gif", /^R0lGOD[dl]h/u],
  ["image/webp", /^UklGR.{6}XRUJQ/u],
];

/** CSS 의 값이 아닌 글이 들어가는 속성. */
const PLAIN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "class",
  "id",
  "in",
  "in2",
  "lang",
  "result",
]);

/**
 * 파일 밖을 가리키는 주소를 빼고, `id` 를 하나씩만 남긴다.
 *
 * 내보낸 책에서 epubcheck 오류가 나는 것도 여기서 없앤다. 겹치거나 이름 규칙을 어긴 `id`(`RSC-005`), 없는 곳을 가리키는
 * 주소(`RSC-012`), 스파인에 없는 문서 속의 링크(`RSC-011`)다.
 */
export function localize(root: XmlElement): XmlElement {
  const targets = nameTargets(root);
  const scope = {
    resolve: targets.address,
    resolveAgain: targets.newAddress,
    budget: cssBudget(),
  };
  const cleanAttribute = (element: XmlElement, attribute: XmlAttribute): XmlAttribute[] => {
    const cleaned = cleanAttributeValue(element, attribute);
    return cleaned === undefined ? [] : [{ ...attribute, value: cleaned }];
  };
  const cleanAttributeValue = (element: XmlElement, { ns, name, value }: XmlAttribute) => {
    if (name === "href") {
      return cleanHref(element, value, scope.resolve);
    }
    if (name === "id") {
      return targets.idOf(element);
    }
    if (ns !== "" || PLAIN_ATTRIBUTES.has(name)) {
      return value;
    }
    return name === "style" ? cleanStyleAttribute(value, scope) : cleanValue(name, value, scope);
  };
  const cleanChildren = ({ name, children }: XmlElement): XmlNode[] => {
    if (name !== "style") {
      return children.map((child) => (child.kind === "element" ? clean(child) : child));
    }
    const css = children.map((child) => (child.kind === "text" ? child.text : "")).join("");
    const text = cleanStylesheet(css, scope);
    return text === "" ? [] : [{ kind: "text", text }];
  };
  const clean = (element: XmlElement): XmlElement => ({
    ...element,
    attributes: element.attributes.flatMap((attribute) => cleanAttribute(element, attribute)),
    children: cleanChildren(element),
  });
  return clean(root);
}

function cleanHref({ name }: XmlElement, value: string, resolve: ResolveLocal) {
  switch (name) {
    // 그림 속의 링크는 눌리지 않는다. 문서 안을 가리켜도 epubcheck 는 스파인에 없는 문서로 가는 링크로 본다.
    case "a":
      return;
    case "image":
      return embeddedRaster(value);
    default:
      return resolve(value);
  }
}

/**
 * `<image>` 에 바로 넣은 래스터 그림. SVG 와 HTML 은 `data:` 안에서도 문서라 받지 않는다. 형식은 적힌 것보다 바이트를 믿는다.
 * `data:img/png` 처럼 틀리게 적어도 브라우저는 그린다.
 */
function embeddedRaster(address: string): string | undefined {
  const base64 = DATA_ADDRESS.exec(address)?.groups?.base64?.replaceAll(SPACES, "");
  const mediaType = RASTERS.find(([, start]) => start.test(base64 ?? ""))?.[0];
  return mediaType && `data:${mediaType};base64,${base64}`;
}

interface Targets {
  readonly address: ResolveLocal;
  /** `address` 가 준 주소만 그대로 돌려준다. */
  readonly newAddress: ResolveLocal;
  /** 요소가 가질 `id`. 겹친 것 가운데 뒤의 것은 갖지 않는다. */
  readonly idOf: (element: XmlElement) => string | undefined;
}

/** 브라우저처럼 같은 `id` 가운데 첫 요소를 가리키게 하고, 이름 규칙을 어긴 `id` 를 바꾼다. */
function nameTargets(root: XmlElement): Targets {
  const targets = new Map<string, XmlElement>();
  const elements = elementsOf(root);
  for (const element of elements) {
    const id = attributeOf(element, "id");
    if (id && !targets.has(id)) {
      targets.set(id, element);
    }
  }
  const names = new Map<string, string>();
  const taken = new Set([
    ...[...targets.keys()].filter((id) => SAFE_ID.test(id)),
    ...elements.flatMap(selectedIds),
  ]);
  let renamed = 0;
  for (const id of targets.keys()) {
    let name = id;
    while (!SAFE_ID.test(name) || (name !== id && taken.has(name))) {
      renamed += 1;
      name = `id-${renamed}`;
    }
    taken.add(name);
    names.set(id, name);
  }
  const newAddresses = new Set(Array.from(names.values(), (name) => `#${name}`));
  return {
    newAddress: (address) => (newAddresses.has(address) ? address : undefined),
    address: (address) => {
      const local = address.trim();
      if (!local.startsWith("#")) {
        return;
      }
      const id = local.slice(1);
      const name = names.get(id) ?? names.get(decodeFragment(id));
      return name === undefined ? undefined : `#${name}`;
    },
    idOf: (element) => {
      const id = attributeOf(element, "id") ?? "";
      return targets.get(id) === element ? names.get(id) : undefined;
    },
  };
}

/** 스타일시트가 이미 쓰는 이름. 새 이름과 겹치면 상관없는 규칙이 걸린다. */
const selectedIds = (element: XmlElement): string[] =>
  element.name === "style" ? Array.from(textOf(element).matchAll(NEW_NAME), ([name]) => name) : [];

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}
