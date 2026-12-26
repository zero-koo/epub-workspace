import { NS, type XmlAttribute, type XmlElement } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import type { Book, BookMetadata } from "../book.js";
import { relativeHref } from "../href.js";
import { trimSpace } from "../space.js";
import { OpfError } from "./error.js";
import type { PackageFiles } from "./packageFiles.js";

export interface OpfInput extends PackageFiles, Pick<Book, "title" | "language" | "metadata"> {
  /** `bookIdentifier` 가 준 값. */
  identifier: string;
  /** 밀리초. */
  modifiedAt: number;
  /** 목차 문서의 경로. 스파인 끝에 `linear="no"` 로 넣으므로 `spine` 에는 적지 않는다. */
  navPath: string;
}

const ISBN_PREFIX = /^urn:isbn:/iu;
const MILLISECONDS = /\.\d+Z$/u;
const MARC_CODE = /^[a-z]{3}$/u;

/**
 * EPUB 3 패키지 문서를 쓴다. `opfPath` 는 그 문서를 둘 아카이브 안 경로다. 같은 입력이면 결과가 같다.
 *
 * EPUB 은 빈 메타데이터를 허락하지 않는다. 비어 있거나 공백뿐이면 적지 않고, 꼭 있어야 할 제목과 언어면 `OpfError` 를 던진다.
 */
export function writeOpf(input: OpfInput, opfPath: string): string {
  return nodeXmlAdapter.serializeXML(
    opf("package", { version: "3.0", "unique-identifier": "book-id" }, [
      opf("metadata", {}, metadataElements(input)),
      ...fileElements(input, opfPath),
    ]),
  );
}

function metadataElements(input: OpfInput): XmlElement[] {
  const { author, publisher, isbn, description, subjects, contributors } = input.metadata;
  if (isBlank(input.title)) {
    throw new OpfError("missing-title");
  }
  if (isBlank(input.language)) {
    throw new OpfError("missing-language");
  }
  const isbnNumber = trimSpace(isbn?.replace(ISBN_PREFIX, "") ?? "");
  return [
    dc("identifier", input.identifier, "book-id"),
    ...optional("identifier", isbnNumber && `urn:isbn:${isbnNumber}`),
    dc("title", input.title),
    dc("language", input.language),
    ...optional("creator", author),
    ...contributors.flatMap(contributorElements),
    ...optional("publisher", publisher),
    ...optional("description", description),
    ...subjects.flatMap((subject) => optional("subject", subject)),
    meta(
      { property: "dcterms:modified" },
      new Date(input.modifiedAt).toISOString().replace(MILLISECONDS, "Z"),
    ),
  ];
}

function contributorElements(
  { name, role }: BookMetadata["contributors"][number],
  index: number,
): XmlElement[] {
  if (isBlank(name)) {
    return [];
  }
  const id = `contributor-${index + 1}`;
  const refines = { refines: `#${id}`, property: "role" };
  return [
    dc("contributor", name, id),
    ...(isBlank(role)
      ? []
      : [meta({ ...refines, ...(MARC_CODE.test(role) && { scheme: "marc:relators" }) }, role)]),
  ];
}

function fileElements(input: OpfInput, opfPath: string): XmlElement[] {
  const ids = new Map(input.manifest.map(({ path }, index) => [path, `item-${index + 1}`]));
  const spine = [...input.spine, input.navPath];
  if (ids.size < input.manifest.length || new Set(spine).size < spine.length) {
    throw new OpfError("duplicate-item");
  }
  const idOf = (path: string): string => {
    const id = ids.get(path);
    if (id === undefined) {
      throw new OpfError("unknown-item");
    }
    return id;
  };
  const properties = new Map([[idOf(input.navPath), "nav"]]);
  if (input.coverPath !== undefined) {
    properties.set(idOf(input.coverPath), "cover-image");
  }

  const items = input.manifest.map(({ path, mediaType }) => {
    const id = idOf(path);
    const property = properties.get(id);
    return opf("item", {
      id,
      href: relativeHref(opfPath, path),
      "media-type": mediaType,
      ...(property !== undefined && { properties: property }),
    });
  });
  return [
    opf("manifest", {}, items),
    // 목차 랜드마크가 목차 문서를 가리킨다. 가리켜진 문서가 스파인에 없으면 epubcheck 의 RSC-011 오류다.
    opf("spine", {}, [
      ...input.spine.map((path) => opf("itemref", { idref: idOf(path) })),
      opf("itemref", { idref: idOf(input.navPath), linear: "no" }),
    ]),
  ];
}

const isBlank = (text: string) => trimSpace(text) === "";

const optional = (name: string, text: string | undefined): XmlElement[] =>
  text === undefined || isBlank(text) ? [] : [dc(name, text)];

const dc = (name: string, text: string, id?: string): XmlElement =>
  element(NS.dc, name, id === undefined ? {} : { id }, [{ kind: "text", text }]);

const meta = (attributes: Record<string, string>, text: string): XmlElement =>
  opf("meta", attributes, [{ kind: "text", text }]);

const opf = (
  name: string,
  attributes: Record<string, string>,
  children: XmlElement["children"] = [],
): XmlElement => element(NS.opf, name, attributes, children);

const element = (
  ns: string,
  name: string,
  attributes: Record<string, string>,
  children: XmlElement["children"],
): XmlElement => ({
  kind: "element",
  ns,
  name,
  attributes: Object.entries(attributes).map(
    ([key, value]): XmlAttribute => ({ ns: "", name: key, value }),
  ),
  children,
});
