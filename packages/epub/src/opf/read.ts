import { attributeOf, childElements, NS, textOf, type XmlElement } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import type { BookMetadata } from "../book.js";
import { resolveHref } from "../href.js";
import { trimSpace } from "../space.js";
import { OpfError } from "./error.js";
import type { ManifestItem, PackageFiles } from "./packageFiles.js";

const SPACES = /[ \t\r\n]+/u;
const LINE_BREAK = /[\r\n]/u;
const ISBN_PREFIX = /^(?:urn:)?isbn[: ]/iu;
const ISBN_SCHEME = /isbn/iu;
/** ONIX 코드 목록 5 의 ISBN-10 과 ISBN-13. */
const ONIX_ISBN = new Set(["02", "15"]);

export interface OpfContents extends PackageFiles {
  /** 적지 않은 책이 있다. */
  title?: string;
  /** 적지 않은 책이 있다. */
  language?: string;
  metadata: BookMetadata;
  /** `unique-identifier` 가 가리키는 값. IDPF 방식으로 난독화한 폰트를 푸는 열쇠다(ADR-0016). */
  uniqueIdentifier?: string;
  /** 모든 `dc:identifier`. Adobe 방식의 열쇠인 UUID 는 고유 식별자가 아닌 것에 있기도 하다. */
  identifiers: string[];
  /** 매니페스트에 없는 항목을 가리켜 스파인에서 뺀 수. */
  omittedSpineItems: number;
  toc?: { format: "nav" | "ncx"; path: string };
}

/**
 * 패키지 문서를 읽는다. `opfPath` 는 그 문서의 아카이브 안 경로다.
 *
 * EPUB 2 의 표기도 EPUB 3 의 뜻으로 읽는다(ADR-0005). 두 표기를 섞어 쓴 책이 많아 `version` 으로 가르지 않는다.
 * XML 로 읽을 수 없으면 `XmlError`, 그 밖에는 `OpfError` 를 던진다.
 */
export function readOpf(source: string, opfPath: string): OpfContents {
  const root = nodeXmlAdapter.parseXML(source);
  if (root.ns !== NS.opf || root.name !== "package") {
    throw new OpfError("malformed");
  }
  const spine = opfChild(root, "spine");
  const items = childElements(opfChild(root, "manifest"))
    .filter((element) => isOpf(element, "item"))
    .map((element) => readItem(element, opfPath));
  const { contents, coverItemId } = readMetadata(root);
  return {
    ...contents,
    manifest: items.map(({ path, mediaType }) => ({ path, mediaType })),
    ...readReferences(spine, items, coverItemId),
  };
}

const isOpf = (element: XmlElement, name: string) => element.ns === NS.opf && element.name === name;

function opfChild(parent: XmlElement, name: string): XmlElement {
  const found = childElements(parent).find((element) => isOpf(element, name));
  if (!found) {
    throw new OpfError("malformed");
  }
  return found;
}

function required(element: XmlElement, name: string): string {
  const value = attributeOf(element, name);
  if (value === undefined) {
    throw new OpfError("malformed");
  }
  return value;
}

interface Item extends ManifestItem {
  id: string;
  properties: ReadonlySet<string>;
}

function readItem(element: XmlElement, opfPath: string): Item {
  const properties = new Set(attributeOf(element, "properties")?.split(SPACES));
  const target = resolveHref(opfPath, required(element, "href"));
  if (target.kind === "remote" || properties.has("remote-resources")) {
    throw new OpfError("remote-resource");
  }
  if (target.kind === "unsafe") {
    throw new OpfError("unsafe-path");
  }
  return {
    id: required(element, "id"),
    path: target.path,
    mediaType: trimSpace(required(element, "media-type")).toLowerCase(),
    properties,
  };
}

function readReferences(
  spine: XmlElement,
  items: readonly Item[],
  coverItemId: string | undefined,
): Pick<OpfContents, "spine" | "omittedSpineItems" | "coverPath" | "toc"> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const lookUp = (id: string | undefined) => (id === undefined ? undefined : byId.get(id));

  // EPUB 2 의 `cover` 는 표지 이미지 대신 표지 쪽을 가리키기도 한다.
  const cover = [items.find(({ properties }) => properties.has("cover-image")), lookUp(coverItemId)]
    .filter((item) => item !== undefined)
    .find(({ mediaType }) => mediaType.startsWith("image/"));
  const nav = items.find(({ properties }) => properties.has("nav"));
  const ncx =
    lookUp(attributeOf(spine, "toc")) ??
    items.find(({ mediaType }) => mediaType === "application/x-dtbncx+xml");
  const itemrefs = childElements(spine)
    .filter((element) => isOpf(element, "itemref"))
    .map((element) => lookUp(required(element, "idref")));
  const found = itemrefs.filter((item) => item !== undefined);
  return {
    spine: found.map(({ path }) => path),
    omittedSpineItems: itemrefs.length - found.length,
    ...(cover && { coverPath: cover.path }),
    ...(nav && { toc: { format: "nav", path: nav.path } }),
    ...(!nav && ncx && { toc: { format: "ncx", path: ncx.path } }),
  };
}

/** Dublin Core 요소 하나와 그것을 `refines` 로 꾸민 값. */
interface Entry {
  id: string | undefined;
  value: string;
  element: XmlElement;
  /** 이 요소를 꾸민 `meta`. 같은 속성이 여럿이면 첫 것이다. */
  refinements: ReadonlyMap<string | undefined, XmlElement>;
}

type Entries = (name: string) => readonly Entry[];

/** 값이 빈 요소는 뺀다. */
function groupEntries(elements: readonly XmlElement[], metas: readonly XmlElement[]): Entries {
  const refinements = indexRefinements(metas);
  const entries = elements
    .filter(({ ns }) => ns === NS.dc)
    .map((element) => {
      const id = attributeOf(element, "id");
      const text = trimSpace(textOf(element));
      return {
        id,
        value: element.name === "description" ? text : joinLines(text),
        element,
        refinements: refinements.get(`#${id}`) ?? new Map(),
      };
    })
    .filter(({ value }) => value !== "");
  const byName = Map.groupBy(entries, ({ element }) => element.name);
  return (name) => byName.get(name) ?? [];
}

/** `refines` 와 `property` 로 찾는다. 요소마다 훑으면 같은 `id` 를 되풀이한 입력에서 시간이 제곱으로 는다. */
function indexRefinements(metas: readonly XmlElement[]) {
  const index = new Map<string | undefined, Map<string | undefined, XmlElement>>();
  for (const meta of metas) {
    const target = attributeOf(meta, "refines");
    const property = attributeOf(meta, "property");
    const found = index.get(target) ?? new Map<string | undefined, XmlElement>();
    index.set(target, found);
    if (!found.has(property)) {
      found.set(property, meta);
    }
  }
  return index;
}

/** 보기 좋게 줄을 나눠 적은 값을 한 줄로 잇는다. */
const joinLines = (text: string) =>
  text
    .split(LINE_BREAK)
    .map(trimSpace)
    .filter((line) => line !== "")
    .join(" ");

function readMetadata(root: XmlElement) {
  const elements = childElements(opfChild(root, "metadata")).flatMap((element) =>
    // OPF 2.0 은 옛 책을 위해 한 겹 더 싼 것을 허락한다.
    isOpf(element, "dc-metadata") || isOpf(element, "x-metadata")
      ? childElements(element)
      : [element],
  );
  const metas = elements.filter((element) => isOpf(element, "meta"));
  const all = groupEntries(elements, metas);
  const uniqueId = attributeOf(root, "unique-identifier");
  const cover = metas.find((meta) => attributeOf(meta, "name") === "cover");
  return {
    contents: {
      ...present({
        title: mainTitle(all("title")),
        language: all("language")[0]?.value,
        uniqueIdentifier: all("identifier").find(({ id }) => id !== undefined && id === uniqueId)
          ?.value,
      }),
      identifiers: all("identifier").map(({ value }) => value),
      metadata: readBookMetadata(all),
    },
    coverItemId: cover && attributeOf(cover, "content"),
  };
}

function mainTitle(titles: readonly Entry[]): string | undefined {
  const main = titles.find((title) => refinement(title, "title-type")?.text === "main");
  return (main ?? titles[0])?.value;
}

/** 저자 칸은 하나다. 첫 저자를 두고 나머지 `creator` 는 역할과 함께 기여자로 옮긴다. */
function readBookMetadata(all: Entries): BookMetadata {
  const creators = all("creator");
  const author = creators.find((creator) => ["", "aut"].includes(roleOf(creator)));
  const isbn = all("identifier").find(isIsbn);
  return {
    ...present({
      author: author?.value,
      publisher: all("publisher")[0]?.value,
      isbn: isbn && trimSpace(isbn.value.replace(ISBN_PREFIX, "")),
      description: all("description")[0]?.value,
    }),
    subjects: all("subject").map(({ value }) => value),
    contributors: [
      ...creators
        .filter((creator) => creator !== author)
        .map((creator) => ({ name: creator.value, role: roleOf(creator) || "aut" })),
      ...all("contributor").map((entry) => ({ name: entry.value, role: roleOf(entry) })),
    ],
  };
}

function refinement({ refinements }: Entry, property: string) {
  const meta = refinements.get(property);
  return meta && { text: trimSpace(textOf(meta)), scheme: attributeOf(meta, "scheme") };
}

const roleOf = (entry: Entry) =>
  refinement(entry, "role")?.text ?? trimSpace(attributeOf(entry.element, "role", NS.opf) ?? "");

function isIsbn(identifier: Entry): boolean {
  const type = refinement(identifier, "identifier-type");
  return (
    ISBN_PREFIX.test(identifier.value) ||
    ISBN_SCHEME.test(attributeOf(identifier.element, "scheme", NS.opf) ?? "") ||
    (type?.scheme === "onix:codelist5" && ONIX_ISBN.has(type.text))
  );
}

/** 값이 없는 필드를 뺀다. */
function present<Field extends string>(fields: Record<Field, string | undefined>) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<Record<Field, string>>;
}
