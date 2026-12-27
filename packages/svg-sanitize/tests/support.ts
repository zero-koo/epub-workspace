import { childElements, NS, type XmlElement } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { sanitizeSvg } from "../src/index.js";

export const svg = (body: string, attributes = "") =>
  `<svg xmlns="${NS.svg}" xmlns:xlink="${NS.xlink}"${attributes}>${body}</svg>`;

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** 정화한 글. XML 선언은 뺀다. */
export async function sanitize(source: string): Promise<string> {
  const output = new TextDecoder().decode(await sanitizeSvg(new TextEncoder().encode(source)));
  if (!output.startsWith(DECLARATION)) {
    throw new Error("XML 선언으로 시작하지 않는다");
  }
  return output.slice(DECLARATION.length);
}

const OPENING = /^<svg[^>]*>/u;
const CLOSING = /<\/svg>$/u;

/** `<svg>` 안의 내용만 정화한 것. */
export const sanitizeBody = async (body: string): Promise<string> =>
  (await sanitize(svg(body))).replace(OPENING, "").replace(CLOSING, "");

export async function errorOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
}

export const codeOf = async (source: string | Uint8Array): Promise<unknown> =>
  (
    (await errorOf(() =>
      sanitizeSvg(typeof source === "string" ? new TextEncoder().encode(source) : source),
    )) as { code?: unknown } | undefined
  )?.code;

const allElements = (element: XmlElement): XmlElement[] => [
  element,
  ...childElements(element).flatMap(allElements),
];

const ACTIVE = /^(?:script|foreignobject|iframe|animate.*|set|discard|handler|listener)$/iu;
const LOCAL = /^#[A-Za-z_][\w.-]*$/u;
const RASTER = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]*$/u;
const URL_FUNCTION = /(?<![\w-])url\(\s*["']?(?<address>[^"')]*)/giu;
const LOADING_CSS = /@import|@namespace|@font-face|image-set|expression|src\(/giu;
const ESCAPE = /\\(?:(?<hex>[0-9a-f]{1,6})\s?|(?<char>[^0-9a-f]))/giu;
const unescapeCss = (css: string) =>
  css.replaceAll(ESCAPE, (_, hex?: string, char?: string) =>
    hex ? String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10_ff_ff)) : (char ?? ""),
  );

const valuesOf = ({ attributes }: XmlElement, wanted: string) =>
  attributes.filter(({ name }) => name === wanted).map(({ value }) => value);

/** CSS 가 들어 있는 글. 이벤트 속성과 주소는 따로 본다. */
const cssOf = ({ name: element, attributes, children }: XmlElement): string[] => [
  ...attributes.filter(({ name }) => name !== "class" && name !== "href").map(({ value }) => value),
  ...(element === "style" ? children : []).map((child) =>
    child.kind === "text" ? child.text : "",
  ),
];

/** 정화한 글에 남은 문제를 적는다. 정화 모듈의 코드를 쓰지 않는다. CSS 의 이스케이프는 풀어서 본다. */
export function leftovers(output: string): string[] {
  const elements = allElements(nodeXmlAdapter.parseXML(output));
  const ids = elements.flatMap((element) => valuesOf(element, "id"));
  const css = elements.flatMap(cssOf).map(unescapeCss);
  const isLocal = (address: string) => LOCAL.test(address) && ids.includes(address.slice(1));
  return [
    ...elements
      .filter(({ ns, name }) => ns !== NS.svg || ACTIVE.test(name))
      .map(({ name }) => name),
    ...elements.flatMap(({ attributes }) =>
      attributes.map(({ name }) => name).filter((name) => name.toLowerCase().startsWith("on")),
    ),
    ...ids.filter((id, at) => ids.indexOf(id) !== at),
    ...elements.flatMap((element) =>
      valuesOf(element, "href").filter(
        (href) => !(isLocal(href) || (element.name === "image" && RASTER.test(href))),
      ),
    ),
    ...css.flatMap((text) =>
      Array.from(text.matchAll(URL_FUNCTION), ({ groups }) => groups?.address?.trim() ?? "").filter(
        (address) => !isLocal(address),
      ),
    ),
    ...css.flatMap((text) => text.match(LOADING_CSS) ?? []),
  ];
}
