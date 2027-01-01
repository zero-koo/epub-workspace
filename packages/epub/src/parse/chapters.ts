import {
  type Block,
  type ChapterDoc,
  ChapterError,
  type FootnoteBlock,
  type Inline,
  type ListItem,
  readChapter,
} from "@epub/chapter";
import { XmlError } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { resolveHref } from "../href.js";
import { cleanTitle } from "../nav/toc.js";
import { type Archive, type ArchiveFile, readText } from "./archive.js";
import { EpubError } from "./error.js";
import type { Stylesheets } from "./stylesheets.js";
import type { BookWarning, BookWarningCode } from "./warnings.js";

/** 스파인의 문서 하나를 읽은 것. */
export interface SpineDocument {
  file: ArchiveFile;
  doc: ChapterDoc;
  /** `<title>` 의 글. */
  title: string | undefined;
  /** 읽지 못해 빈 문단 하나를 대신 두었다. */
  isFailed: boolean;
  /** 챕터 번호는 표지 페이지를 뺀 뒤에 정해진다. */
  warnings: Omit<BookWarning, "chapter">[];
}

const SIZE_ERRORS: ReadonlySet<string> = new Set(["body-too-large", "text-too-long", "too-deep"]);

export interface BookContext {
  archive: Archive;
  stylesheets: Stylesheets;
  /** 책에 이미지로 담은 파일인가. 아카이브 안 경로를 받는다. */
  hasImage: (path: string) => boolean;
}

/** 스파인의 문서를 챕터로 바꾼다. 읽지 못하면 빈 챕터를 두고 경고한다. 세로쓰기면 `EpubError` 를 던진다. */
export function readSpineDocument(file: ArchiveFile, context: BookContext): SpineDocument {
  const failed = (code: BookWarningCode): SpineDocument => ({
    file,
    doc: { type: "doc", content: [{ type: "paragraph" }] },
    title: undefined,
    isFailed: true,
    warnings: [{ code, count: 1 }],
  });
  const source = readText(file);
  if (source === undefined) {
    return failed("chapter-too-large");
  }
  try {
    const html = nodeXmlAdapter.parseXML(source.text);
    if (context.stylesheets.isVertical(html, file.path)) {
      throw new EpubError("vertical-writing");
    }
    const { doc, title, warnings } = readChapter(source.text, {
      // 큰 문서를 두 번 파싱하지 않는다.
      xml: { parseXML: () => html },
      fileName: file.path.split("/").at(-1) ?? "",
      imageSrc: (address) => imagePath(address, file, context),
      styleOf: context.stylesheets.textStyles(html, file.path),
    });
    return {
      file,
      doc,
      title,
      isFailed: false,
      warnings: [...warnings, { code: "text-damaged", count: source.isDamaged ? 1 : 0 }],
    };
  } catch (error) {
    if (error instanceof XmlError) {
      return failed("chapter-broken");
    }
    if (error instanceof ChapterError) {
      return failed(SIZE_ERRORS.has(error.code) ? "chapter-too-large" : "chapter-broken");
    }
    throw error;
  }
}

function imagePath(address: string, from: ArchiveFile, { archive, hasImage }: BookContext) {
  const target = resolveHref(from.path, address);
  const path = target.kind === "file" ? archive.find(target.path)?.path : undefined;
  return path !== undefined && hasImage(path) ? path : undefined;
}

type Node = Block | FootnoteBlock | ListItem | Inline;

function* nodesIn(nodes: readonly Node[]): Generator<Node> {
  for (const node of nodes) {
    yield node;
    if ("content" in node && node.content) {
      yield* nodesIn(node.content);
    }
  }
}

/** 글자 없이 이미지 하나만 있는 문서면 그 이미지. */
export function onlyImageOf({ content }: ChapterDoc): string | undefined {
  let image: string | undefined;
  for (const node of nodesIn(content)) {
    if (node.type === "text" && node.text.trim() !== "") {
      return;
    }
    if (node.type === "image") {
      if (image !== undefined) {
        return;
      }
      image = node.attrs.src;
    }
  }
  return image;
}

/** 문서의 첫 제목. 없으면 빈 글자다. */
export function firstHeadingOf({ content }: ChapterDoc): string {
  for (const node of nodesIn(content)) {
    if (node.type === "heading") {
      const title = cleanTitle(
        (node.content ?? []).map((part) => (part.type === "text" ? part.text : " ")).join(""),
      );
      if (title !== "") {
        return title;
      }
    }
  }
  return "";
}
