import { UNTITLED_ATTRIBUTE } from "@epub/chapter";
import {
  attributeOf,
  childElements,
  NS,
  textOf,
  type XmlElement,
  XmlError,
  type XmlNode,
} from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { resolveHref } from "../href.js";
import {
  cleanTitle,
  isNonEmpty,
  type NonEmpty,
  type Toc,
  type TocEntry,
  type TocTarget,
} from "./toc.js";

/**
 * 목차가 겹칠 수 있는 깊이. 더 깊은 항목은 이 깊이에 나란히 둔다. 목차 문서는 한 단계에 요소를 둘씩 써서,
 * 받아 두면 내보낼 때 `@epub/xml` 의 `MAX_DEPTH` 를 넘는다.
 */
const MAX_TOC_DEPTH = 100;

export interface TocSource {
  /** 아카이브 루트에서 시작하는 경로. 목차의 `href` 는 이 파일의 위치에서 푼다. */
  readonly path: string;
  /** `nav.xhtml` 이나 NCX 의 글. */
  readonly xml: string;
}

export interface SpineChapter {
  readonly path: string;
  readonly title: string;
}

export type TocWarning =
  /** 목차가 깨졌거나 쓸 항목이 없어 스파인으로 목차를 만들었다. */
  | { readonly code: "unusable-toc" }
  /** 항목이 갈 곳이 없거나 그곳이 스파인에 없다. 하위 항목이 남으면 묶는 제목으로 두고, 아니면 뺀다. */
  | { readonly code: "broken-link"; readonly title: string };

/** 파일에 적힌 그대로의 항목. NCX 와 `nav.xhtml` 이 여기서 같아진다. */
interface RawEntry {
  readonly title: string;
  readonly href: string | undefined;
  readonly children: readonly RawEntry[];
}

/**
 * 목차 문서나 NCX 를 읽는다. 없거나 쓸 수 없으면 스파인의 순서와 챕터 제목으로 만든다.
 *
 * 스파인에 없는 파일은 책의 챕터가 되지 않으므로, 아카이브에 있어도 갈 수 없는 곳으로 본다.
 */
export function readToc(
  source: TocSource | undefined,
  spine: NonEmpty<SpineChapter>,
): { toc: Toc; warnings: TocWarning[] } {
  if (source === undefined) {
    return { toc: tocFromSpine(spine), warnings: [] };
  }
  const { entries, warnings } = linkEntries(readEntries(source.xml), source.path, spine);
  return isNonEmpty(entries)
    ? { toc: entries, warnings }
    : { toc: tocFromSpine(spine), warnings: [...warnings, { code: "unusable-toc" }] };
}

function tocFromSpine([first, ...rest]: NonEmpty<SpineChapter>): Toc {
  const toEntry = ({ path, title }: SpineChapter): TocEntry => ({
    title: cleanTitle(title),
    target: { path },
    children: [],
  });
  return [toEntry(first), ...rest.map(toEntry)];
}

function linkEntries(raw: readonly RawEntry[], from: string, spine: readonly SpineChapter[]) {
  // macOS 에서 만든 책은 파일 이름과 href 의 한글 정규화가 다를 수 있다. EPUB 은 둘을 같은 이름으로 본다.
  const paths = new Map(spine.map(({ path }) => [path.normalize("NFC"), path]));
  const warnings: TocWarning[] = [];

  const findTarget = (href: string): TocTarget | undefined => {
    const target = resolveHref(from, href);
    if (target.kind !== "file") {
      return undefined;
    }
    const path = paths.get(target.path.normalize("NFC"));
    if (path === undefined) {
      return undefined;
    }
    return target.fragment ? { path, fragment: target.fragment } : { path };
  };

  const link = (entry: RawEntry, depth: number): TocEntry[] => {
    const isDeepest = depth === MAX_TOC_DEPTH;
    const title = cleanTitle(entry.title);
    const target = entry.href === undefined ? undefined : findTarget(entry.href);
    const below = entry.children.flatMap((child) => link(child, isDeepest ? depth : depth + 1));
    const [children, siblings] = isDeepest ? [[], below] : [below, []];
    if (target !== undefined) {
      return [{ title, target, children }, ...siblings];
    }
    if (entry.href !== undefined || below.length === 0) {
      warnings.push({ code: "broken-link", title });
    }
    return isNonEmpty(children) ? [{ title, children }] : siblings;
  };

  return { entries: raw.flatMap((entry) => link(entry, 1)), warnings };
}

/** 랜드마크가 표지라고 가리키는 문서의 경로. NCX 에는 랜드마크가 없다. */
export function readCoverPage({ path, xml }: TocSource): string | undefined {
  const root = parse(xml);
  const landmarks = root && findElement([root], (element) => isNav(element, "landmarks"));
  const cover = landmarks && findElement([landmarks], (element) => hasType(element, "cover"));
  const target = cover && resolveHref(path, attributeOf(cover, "href") ?? "");
  return target?.kind === "file" ? target.path : undefined;
}

function readEntries(xml: string): RawEntry[] {
  const root = parse(xml);
  if (root === undefined) {
    return [];
  }
  return root.name === "ncx"
    ? childrenNamed(root, "navMap").flatMap(readNavPoints)
    : readTocNav(root);
}

/** 목차가 깨졌다고 책을 버리지 않는다. */
function parse(xml: string): XmlElement | undefined {
  try {
    return nodeXmlAdapter.parseXML(xml);
  } catch (error) {
    if (error instanceof XmlError) {
      return undefined;
    }
    throw error;
  }
}

const childrenNamed = (element: XmlElement, name: string) =>
  childElements(element).filter((child) => child.name === name);

/** `playOrder` 는 보지 않는다. 틀린 책이 많고, 규격에서도 순서는 문서의 순서다. */
function readNavPoints(parent: XmlElement): RawEntry[] {
  return childrenNamed(parent, "navPoint").map((point) => {
    const [label] = childrenNamed(point, "navLabel");
    const [content] = childrenNamed(point, "content");
    return {
      title: label ? textOf(label) : "",
      href: content && attributeOf(content, "src"),
      children: readNavPoints(point),
    };
  });
}

function readTocNav(root: XmlElement): RawEntry[] {
  const nav = findElement([root], (element) => isNav(element, "toc"));
  return nav ? childrenNamed(nav, "ol").flatMap(readList) : [];
}

const TOKEN_SEPARATOR = /\s+/u;

const hasType = (element: XmlElement, type: string) =>
  (attributeOf(element, "type", NS.epub) ?? "").split(TOKEN_SEPARATOR).includes(type);

const isNav = (element: XmlElement, type: string) =>
  element.name === "nav" && hasType(element, type);

function readList(list: XmlElement): RawEntry[] {
  return childrenNamed(list, "li").map((item) => {
    const label = item.children.filter((node) => node.kind !== "element" || node.name !== "ol");
    const anchor = findElement(
      label,
      (element) => element.name === "a" && attributeOf(element, "href") !== undefined,
    );
    const text = label.map(labelText).join("");
    return {
      title: text.trim() === "" && anchor ? (attributeOf(anchor, "title") ?? "") : text,
      href: anchor && attributeOf(anchor, "href"),
      children: childrenNamed(item, "ol").flatMap(readList),
    };
  });
}

function findElement(
  nodes: readonly XmlNode[],
  matches: (element: XmlElement) => boolean,
): XmlElement | undefined {
  for (const node of nodes) {
    if (node.kind === "element") {
      const found = matches(node) ? node : findElement(node.children, matches);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** 제목에서 태그를 벗긴 글. 이미지는 대체 텍스트로 읽고, 루비의 읽기와 `writeNav` 가 채운 「제목 없음」은 뺀다. */
function labelText(node: XmlNode): string {
  if (node.kind !== "element") {
    return textOf(node);
  }
  if (attributeOf(node, UNTITLED_ATTRIBUTE) !== undefined) {
    return "";
  }
  switch (node.name) {
    case "br":
      return " ";
    case "img":
      return attributeOf(node, "alt") ?? "";
    case "rp":
    case "rt":
      return "";
    default:
      return node.children.map(labelText).join("");
  }
}
