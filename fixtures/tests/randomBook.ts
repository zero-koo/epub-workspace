// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import type { Block, ChapterDoc, FootnoteBlock, ListItem } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import type { Book, BookAsset, BookMetadata, BookTocEntry } from "@epub/epub";
import {
  type Arbitrary,
  array,
  boolean,
  constant,
  constantFrom,
  nat,
  oneof,
  option,
  record,
  string,
  tuple,
  uint8Array,
} from "fast-check";
import { GIF, png } from "../src/synthetic.js";

const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const SPACES = /[ \t\r\n]+/gu;

/** 양 끝에 공백이 없는 한 줄. 제목과 메타데이터는 읽을 때 이렇게 다듬는다. */
const line = oneof(
  constantFrom(
    "1화",
    "-",
    "제목 없음",
    "검은 별 <&> 바다",
    "漢字",
    "각주".normalize("NFD"),
    "]]>",
    "\"'",
    "👩‍💻",
  ),
  string({ unit: "binary", minLength: 1, maxLength: 12 }).map((text) =>
    text.replaceAll(NOT_XML, "").replaceAll(SPACES, " ").trim(),
  ),
).filter((text) => text !== "");

const metadata: Arbitrary<BookMetadata> = record(
  {
    author: line,
    publisher: line,
    isbn: constantFrom("9788900000001", "978-89-000-0000-1"),
    description: array(line, { minLength: 1, maxLength: 3 }).map((lines) => lines.join("\n\n")),
    subjects: array(line, { maxLength: 3 }),
    contributors: array(record({ name: line, role: oneof(constantFrom("ill", "aut", ""), line) }), {
      maxLength: 3,
    }),
  },
  { requiredKeys: ["subjects", "contributors"] },
);

const SVG = "image/svg+xml";

/** 형식마다 파일의 앞부분. 그림은 그대로도 열린다. 끝 뒤에 붙은 바이트는 무시되므로 책마다 내용을 다르게 할 수 있다. */
const FORMATS = {
  "image/png": png(1, 2, 3),
  "image/gif": GIF,
  [SVG]: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'),
  "font/woff2": Buffer.from("wOF2"),
};

const assetOf = (mediaType: Arbitrary<keyof typeof FORMATS>): Arbitrary<Omit<BookAsset, "id">> =>
  tuple(mediaType, uint8Array({ maxLength: 40 }), boolean()).map(([type, rest, isStreamed]) => {
    // SVG 는 글이라 뒤에 아무 바이트나 붙일 수 없다.
    const tail = type === SVG ? Buffer.from(" ".repeat(rest.length)) : rest;
    const bytes = Buffer.concat([FORMATS[type], tail]);
    return {
      mediaType: type,
      data: isStreamed ? () => Readable.from([bytes]) : bytes,
      ...(type === SVG && { isUnsanitizedSvg: true as const }),
    };
  });

const image = assetOf(constantFrom("image/png", "image/gif", SVG));

/** 생성한 문서의 이미지가 책에 있는 이미지를 가리키게 한다. */
function withImages(doc: ChapterDoc, ids: readonly string[]): ChapterDoc {
  const visit = <Node extends Block | FootnoteBlock | ListItem>(node: Node): Node => {
    if (node.type === "image") {
      const at = node.attrs.src.length;
      return { ...node, attrs: { ...node.attrs, src: ids[at % ids.length] } };
    }
    return "content" in node && node.type !== "paragraph" && node.type !== "heading"
      ? { ...node, content: (node.content as readonly Block[]).map(visit) }
      : node;
  };
  return { ...doc, content: doc.content.map(visit) as unknown as ChapterDoc["content"] };
}

/** 챕터를 섞인 순서로, 여러 번, 겹쳐서 가리키는 목차. 하위 항목이 없는 묶는 제목은 EPUB 에 적을 수 없어 만들지 않는다. */
function tocOf(chapters: number, depth = 3): Arbitrary<BookTocEntry[]> {
  const chapter = nat({ max: chapters - 1 });
  const title = oneof(line, constant(""));
  const leaf = record({ title, chapter, children: constant<BookTocEntry[]>([]) });
  if (depth === 1) {
    return array(leaf, { minLength: 1, maxLength: 3 });
  }
  const children = tocOf(chapters, depth - 1);
  return array(oneof(leaf, record({ title, chapter, children }), record({ title, children })), {
    minLength: 1,
    maxLength: 3,
  });
}

/** 목차가 가리키는 챕터는 처음 나온 비지 않은 제목을 갖는다. 읽을 때 목차의 제목을 먼저 믿기 때문이다(docs/ARCHITECTURE.md §7.2). */
function titlesIn(toc: readonly BookTocEntry[]): Map<number, string> {
  const titles = new Map<number, string>();
  const visit = ({ title, chapter, children }: BookTocEntry) => {
    if (chapter !== undefined && title !== "" && !titles.has(chapter)) {
      titles.set(chapter, title);
    }
    children.forEach(visit);
  };
  toc.forEach(visit);
  return titles;
}

export const books = (): Arbitrary<Book> =>
  tuple(
    record({
      title: line,
      language: constantFrom("ko", "ko-KR", "en", "zh-Hant-TW", "und"),
      metadata,
    }),
    array(record({ title: oneof(line, constant("")), doc: chapterDocs() }), {
      minLength: 1,
      maxLength: 4,
    }),
    tuple(image, array(oneof(image, assetOf(constant("font/woff2"))), { maxLength: 4 })),
    option(nat()),
  ).chain(([fields, written, [first, others], cover]) => {
    const assets = [first, ...others].map(
      (asset, at): BookAsset => ({ id: `에셋 ${at}`, ...asset }),
    );
    const images = assets
      .filter(({ mediaType }) => mediaType.startsWith("image/"))
      .map(({ id }) => id);
    return option(tocOf(written.length)).map((toc): Book => {
      const titles = titlesIn(toc ?? []);
      const coverId = cover === null ? undefined : images[cover % images.length];
      return {
        ...fields,
        chapters: written.map(({ title, doc }, at) => ({
          title: titles.get(at) ?? title,
          doc: withImages(doc, images),
        })),
        assets,
        ...(coverId !== undefined && { coverId }),
        ...(toc !== null && { toc }),
      };
    });
  });
