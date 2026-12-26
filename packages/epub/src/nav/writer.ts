import { NS, type XmlAttribute, type XmlElement, type XmlNode } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { relativeHref } from "../href.js";
import {
  cleanTitle,
  isNonEmpty,
  type NonEmpty,
  type Toc,
  type TocEntry,
  type TocTarget,
} from "./toc.js";

export interface NavDocument {
  /** 목차 문서를 둘 경로. 아카이브 루트에서 시작한다. */
  readonly path: string;
  /** 책의 언어 태그. */
  readonly language: string;
  readonly toc: Toc;
  /** 랜드마크로 적을 파일의 경로. 목차 자신은 늘 적는다. */
  readonly landmarks: {
    /** 표지 페이지. 이미지가 아니라 스파인에 있는 XHTML 이다. */
    readonly cover?: string;
    /** 본문이 시작되는 챕터. */
    readonly bodyStart: string;
  };
}

const KOREAN_TAG = /^ko(?:-|$)/iu;

const KOREAN = { toc: "목차", cover: "표지", bodyStart: "본문", untitled: "제목 없음" };
const ENGLISH: typeof KOREAN = {
  toc: "Contents",
  cover: "Cover",
  bodyStart: "Start of Content",
  untitled: "Untitled",
};

const TOC_ID = "toc";

/** 「제목 없음」이 작가가 지은 제목이 아니라는 표시. 다시 읽을 때 빈 제목으로 되돌린다. */
export const UNTITLED_ATTRIBUTE = "data-untitled";

/**
 * 목차 문서(`nav.xhtml`)를 쓴다. 제목이 빈 항목은 리더 앱에서 누를 수 없어 「제목 없음」으로 적고 `UNTITLED_ATTRIBUTE` 를 붙인다.
 *
 * 내보낼 챕터에 없는 `fragment` 는 부르는 쪽이 뗀다. 남기면 RSC-012 오류가 난다.
 */
export function writeNav({ path, language, toc, landmarks }: NavDocument): string {
  const words = KOREAN_TAG.test(language) ? KOREAN : ENGLISH;

  const item = ({ title, target, children }: TocEntry): XmlElement => {
    const written = cleanTitle(title);
    const label = [written || words.untitled];
    const mark = written === "" ? { [UNTITLED_ATTRIBUTE]: "" } : {};
    return element("li", {}, [
      target
        ? element("a", { ...mark, href: hrefOf(path, target) }, label)
        : element("span", mark, label),
      ...(isNonEmpty(children) ? [list(children)] : []),
    ]);
  };
  const list = (entries: NonEmpty<TocEntry>) => element("ol", {}, entries.map(item));

  const landmark = (type: string, text: string, href: string) =>
    element("li", {}, [element("a", { "epub:type": type, href }, [text])]);

  return nodeXmlAdapter.serializeXML(
    element("html", { lang: language, "xml:lang": language }, [
      element("head", {}, [element("title", {}, [words.toc])]),
      element("body", {}, [
        element("nav", { "epub:type": "toc", id: TOC_ID }, [
          element("h1", {}, [words.toc]),
          list(toc),
        ]),
        element("nav", { "epub:type": "landmarks", hidden: "hidden" }, [
          element("ol", {}, [
            ...(landmarks.cover === undefined
              ? []
              : [landmark("cover", words.cover, relativeHref(path, landmarks.cover))]),
            landmark("toc", words.toc, hrefOf(path, { path, fragment: TOC_ID })),
            landmark("bodymatter", words.bodyStart, relativeHref(path, landmarks.bodyStart)),
          ]),
        ]),
      ]),
    ]),
  );
}

function hrefOf(from: string, { path, fragment }: TocTarget): string {
  const href = relativeHref(from, path);
  return fragment === undefined ? href : `${href}#${encodeURIComponent(fragment)}`;
}

type AttributeName =
  typeof UNTITLED_ATTRIBUTE | "epub:type" | "hidden" | "href" | "id" | "lang" | "xml:lang";

function element(
  name: string,
  attributes: Partial<Record<AttributeName, string>>,
  children: readonly (XmlElement | string)[],
): XmlElement {
  return {
    kind: "element",
    ns: NS.xhtml,
    name,
    attributes: Object.entries(attributes).map(toAttribute),
    children: children.map(
      (child): XmlNode => (typeof child === "string" ? { kind: "text", text: child } : child),
    ),
  };
}

function toAttribute([key, value]: [string, string]): XmlAttribute {
  switch (key) {
    case "epub:type":
      return { ns: NS.epub, name: "type", value };
    case "xml:lang":
      return { ns: NS.xml, name: "lang", value };
    default:
      return { ns: "", name: key, value };
  }
}
