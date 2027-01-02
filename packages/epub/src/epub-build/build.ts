import { type ChapterDoc, writeChapter } from "@epub/chapter";
import { nodeXmlAdapter } from "@epub/xml/node";
import type { Book, BookAsset, BookTocEntry } from "../book.js";
import { BASIC_STYLE, bookStyleCss } from "../bookStyle.js";
import { type EpubFile, writeEpubZip } from "../epub-zip/write.js";
import { relativeHref } from "../href.js";
import { readToc } from "../nav/reader.js";
import { isNonEmpty, type Toc, type TocEntry, XML_FORBIDDEN } from "../nav/toc.js";
import { writeNav } from "../nav/writer.js";
import { type OpfInput, writeOpf } from "../opf/write.js";
import { BuildError } from "./error.js";
import { languageTag } from "./language.js";

const OPF_PATH = "OEBPS/content.opf";
const NAV_PATH = "OEBPS/nav.xhtml";
const STYLE_PATH = "OEBPS/style.css";
const COVER_PATH = "OEBPS/text/cover.xhtml";

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${OPF_PATH}" media-type="application/oebps-package+xml"/></rootfiles></container>
`;

/** 편집기가 받는 에셋의 형식(docs/REQUIREMENTS.md §5.4). */
const FORMATS = new Map([
  ["image/png", { kind: "image", extension: "png" }],
  ["image/jpeg", { kind: "image", extension: "jpg" }],
  ["image/webp", { kind: "image", extension: "webp" }],
  ["image/gif", { kind: "image", extension: "gif" }],
  ["image/svg+xml", { kind: "image", extension: "svg" }],
  ["font/woff2", { kind: "font", extension: "woff2" }],
]);

interface PackagedFile extends EpubFile {
  mediaType: string;
}

interface PackagedAsset extends PackagedFile {
  id: string;
  kind: string;
}

/**
 * 책을 `.epub` 바이트로 만든다. 같은 입력이면 같은 zlib 에서 바이트까지 같다. 챕터는 `validateShape` 를 통과한 문서여야 하고, 목차는
 * `readToc` 가 주는 것처럼 100단계까지만 겹친다.
 *
 * 만들 수 없는 책이면 스트림을 주기 전에 `BuildError` 나 `OpfError` 를 던진다. 에셋을 읽다 난 오류는 스트림에서 그대로 나온다. 그때까지
 * 나온 바이트는 버린다.
 */
export function buildEpub(
  book: Book,
  { identifier, modifiedAt }: Pick<OpfInput, "identifier" | "modifiedAt">,
): AsyncGenerator<Uint8Array> {
  const { title, metadata, toc, ...rest } = writableText({
    title: book.title,
    metadata: book.metadata,
    toc: book.toc ?? [],
    language: book.language,
  });
  const language = languageTag(rest.language);
  const assets = book.assets.map(packageAsset);
  const images = new Map(
    assets.filter(({ kind }) => kind === "image").map(({ id, path }) => [id, path]),
  );

  const coverPath = book.coverId === undefined ? undefined : images.get(book.coverId);
  if (book.coverId !== undefined && coverPath === undefined) {
    throw new BuildError("missing-cover");
  }

  const writePage = (path: string, pageTitle: string, doc: ChapterDoc, chapter?: number) =>
    xhtml(
      path,
      writeChapter(doc, {
        xml: nodeXmlAdapter,
        title: pageTitle,
        language,
        imageSrc: (id) => {
          const image = images.get(id);
          if (image === undefined) {
            throw new BuildError("missing-image", chapter);
          }
          return relativeHref(path, image);
        },
        stylesheets: [relativeHref(path, STYLE_PATH)],
      }),
    );
  const chapters = book.chapters.map((chapter, index) => {
    const chapterTitle = writableText(chapter.title);
    const path = `OEBPS/text/chapter-${index + 1}.xhtml`;
    return { ...writePage(path, chapterTitle, chapter.doc, index), title: chapterTitle };
  });
  if (!isNonEmpty(chapters)) {
    throw new BuildError("no-chapters");
  }
  const cover =
    book.coverId === undefined
      ? undefined
      : writePage(COVER_PATH, title, coverDoc(book.coverId, title));
  const pages: PackagedFile[] = cover === undefined ? [...chapters] : [cover, ...chapters];

  const nav = writeNav({
    path: NAV_PATH,
    language,
    toc: linkToc(toc, chapters) ?? readToc(undefined, chapters).toc,
    landmarks: {
      ...(cover !== undefined && { cover: cover.path }),
      bodyStart: chapters[0].path,
    },
  });
  const files: PackagedFile[] = [
    xhtml(NAV_PATH, nav),
    {
      path: STYLE_PATH,
      mediaType: "text/css",
      data: encode(bookStyleCss(book.style ?? BASIC_STYLE)),
    },
    ...pages,
    ...assets,
  ];
  const opf = writeOpf(
    {
      identifier,
      modifiedAt,
      title,
      language,
      metadata,
      manifest: files,
      spine: pages.map(({ path }) => path),
      navPath: NAV_PATH,
      ...(coverPath !== undefined && { coverPath }),
    },
    OPF_PATH,
  );
  return writeEpubZip([
    { path: "META-INF/container.xml", data: encode(CONTAINER) },
    { path: OPF_PATH, data: encode(opf) },
    ...files,
  ]);
}

const encode = (text: string) => new TextEncoder().encode(text);

const xhtml = (path: string, text: string): PackagedFile => ({
  path,
  mediaType: "application/xhtml+xml",
  data: encode(text),
});

/** 모든 글자에서 XML 이 받지 않는 제어 문자와 짝 없는 서로게이트를 뺀다. 챕터의 글자는 저장할 때 검사했다(docs/ARCHITECTURE.md §9.3). */
const writableText = <T>(fields: T): T =>
  JSON.parse(JSON.stringify(fields), (_, value: unknown) =>
    typeof value === "string" ? value.replaceAll(XML_FORBIDDEN, "") : value,
  );

/** 에셋의 id 는 파일 이름으로 쓸 수 없는 글자일 수 있어 번호로 이름을 짓는다. */
function packageAsset({ id, mediaType, data }: BookAsset, index: number): PackagedAsset {
  const format = FORMATS.get(mediaType);
  if (format === undefined) {
    throw new BuildError("unsupported-asset");
  }
  const { kind, extension } = format;
  return { id, kind, mediaType, data, path: `OEBPS/${kind}s/${kind}-${index + 1}.${extension}` };
}

/** 글자 없이 이미지 하나만 둔다. 다시 가져올 때 이 모양과 랜드마크를 보고 챕터에서 뺀다. */
const coverDoc = (src: string, alt: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "image", attrs: { src, alt } }],
});

/** 하위 항목이 없는 묶는 제목은 EPUB 에 적을 수 없어 뺀다. 남는 항목이 없으면 `undefined` 다. */
function linkToc(toc: readonly BookTocEntry[], chapters: readonly PackagedFile[]): Toc | undefined {
  const link = ({ title, chapter, children }: BookTocEntry): TocEntry[] => {
    const below = children.flatMap(link);
    if (chapter === undefined) {
      return isNonEmpty(below) ? [{ title, children: below }] : [];
    }
    const path = chapters[chapter]?.path;
    if (path === undefined) {
      throw new BuildError("missing-chapter");
    }
    return [{ title, target: { path }, children: below }];
  };
  const entries = toc.flatMap(link);
  return isNonEmpty(entries) ? entries : undefined;
}
