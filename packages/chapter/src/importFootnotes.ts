import { attributeOf, childElements, NS, type XmlElement } from "@epub/xml";
import { FOOTNOTE_ID } from "./validateShape.js";

const SPACE = /\s+/u;
const DPUB = /^doc-/u;

export const hasRole = (element: XmlElement, types: readonly string[]) => {
  const written = [
    ...(attributeOf(element, "type", NS.epub) ?? "").split(SPACE),
    ...(attributeOf(element, "role") ?? "").split(SPACE).map((role) => role.replace(DPUB, "")),
  ];
  return types.some((type) => written.includes(type));
};

export interface FootnoteIndex {
  readonly footnoteIds: ReadonlyMap<XmlElement, string>;
  /** 원본의 id 에서 문서의 각주 id 로. */
  readonly footnoteTargets: ReadonlyMap<string, string>;
}

/** 각주는 참조보다 뒤에 있어 먼저 찾아 둔다. 문서의 id 규칙(§5.4)에 맞지 않거나 겹치는 id 는 새로 짓는다. */
export function findFootnotes(root: XmlElement): FootnoteIndex {
  const found: { element: XmlElement; ids: string[] }[] = [];
  const visit = (element: XmlElement, outer: string[]) => {
    const isFootnote =
      element.name !== "a" && hasRole(element, ["footnote", "endnote", "rearnote"]);
    const ids = isFootnote ? [] : outer;
    if (isFootnote) {
      found.push({ element, ids });
    }
    const id = attributeOf(element, "id");
    if (id !== undefined) {
      ids.push(id);
    }
    for (const child of childElements(element)) {
      visit(child, ids);
    }
  };
  visit(root, []);

  const written = new Set(
    found.map(({ ids: [id = ""] }) => id).filter((id) => FOOTNOTE_ID.test(id)),
  );
  const footnoteIds = new Map<XmlElement, string>();
  const footnoteTargets = new Map<string, string>();
  const used = new Set<string>();
  let turn = 0;
  for (const { element, ids } of found) {
    let [id = ""] = ids;
    if (!written.has(id) || used.has(id)) {
      do {
        turn += 1;
        id = `fn${turn}`;
      } while (written.has(id));
    }
    used.add(id);
    footnoteIds.set(element, id);
    for (const anchor of ids) {
      if (!footnoteTargets.has(anchor)) {
        footnoteTargets.set(anchor, id);
      }
    }
  }
  return { footnoteIds, footnoteTargets };
}

const OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/iu;

/** 스킴이 있거나 다른 호스트를 가리키지 않는가. 브라우저는 주소 속의 공백을 빼고 읽는다. */
export function isInsideBook(src: string): boolean {
  const address = src.replaceAll(/\s/gu, "");
  return address !== "" && !OUTSIDE.test(address);
}

/**
 * 제 파일을 이름까지 적어 가리키는 책이 많다(`ch1.xhtml#fn1`). 이 파일의 이름은 모르므로 참조 표시라고 적혀 있을 때만
 * 앞의 경로를 보지 않는다.
 */
export function footnoteIdOf(
  href: string,
  isReference: boolean,
  targets: ReadonlyMap<string, string>,
): string | undefined {
  const [path = "", fragment = ""] = href.trim().split("#");
  if (path !== "" && !(isReference && isInsideBook(path))) {
    return;
  }
  return targets.get(fragment) ?? targets.get(decode(fragment));
}

function decode(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}
