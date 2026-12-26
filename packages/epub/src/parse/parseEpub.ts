import type { Book } from "../book.js";
import { languageTag } from "../epub-build/language.js";
import { readZip } from "../epub-zip/read.js";
import { type OpfContents, readOpf } from "../opf/read.js";
import { Archive, type ArchiveFile, readRequiredText } from "./archive.js";
import { readAssets } from "./assets.js";
import {
  type BookContext,
  firstHeadingOf,
  onlyImageOf,
  readSpineDocument,
  type SpineDocument,
} from "./chapters.js";
import { findPackage } from "./container.js";
import { EpubError } from "./error.js";
import { findObfuscated } from "./fonts.js";
import { chapterTitles, findToc, toBookToc } from "./toc.js";
import { type BookWarning, limitWarnings } from "./warnings.js";
import { WritingModes } from "./writingMode.js";

export interface ParsedEpub {
  book: Book;
  /** 잃거나 바꾼 것. 많아야 500건이다. */
  warnings: BookWarning[];
  /** 상한을 넘어 뺀 경고의 수. */
  omittedWarnings: number;
}

/** 압축 업로드의 상한(docs/REQUIREMENTS.md §7.2). 올리기 주소도 막지만, 파일을 메모리에서 푸는 곳이라 한 번 더 본다. */
const MAX_FILE_BYTES = 80_000_000;

/**
 * 믿을 수 없는 `.epub` 을 책으로 읽는다. 저장도 네트워크 요청도 하지 않는다. 규칙은 docs/ARCHITECTURE.md §7.2 에 있다.
 *
 * 책 전체를 가져올 수 없으면 `ZipError`, `XmlError`, `OpfError`, `EpubError` 가운데 하나를 던진다. 챕터 하나를 읽지 못하면 그
 * 자리에 빈 챕터를 두고 경고한다.
 *
 * 제목은 책에 없으면 빈 글자다. 길이 상한은 저장하는 쪽이 본다.
 */
export async function parseEpub(bytes: Uint8Array): Promise<ParsedEpub> {
  if (bytes.length > MAX_FILE_BYTES) {
    throw new EpubError("file-too-large");
  }
  const archive = new Archive(await readZip(bytes));
  const packageFile = findPackage(archive);
  const obfuscated = findObfuscated(archive);
  const opf = readOpf(readRequiredText(packageFile), packageFile.path);
  if (opf.isVertical) {
    throw new EpubError("vertical-writing");
  }

  const language = readLanguage(opf.language);
  const { assets, warnings: assetWarnings } = readAssets(archive, opf, obfuscated);
  const spine = readSpine(archive, opf);
  const toc = findToc(archive, opf, spine.files);
  const context = {
    archive,
    writingModes: new WritingModes(archive),
    hasImage: (path: string) => assets.get(path)?.mediaType.startsWith("image/") === true,
  };
  const documents = readDocuments(spine.files, context);

  const coverPath = archive.find(opf.coverPath ?? "")?.path;
  const coverImage = coverPath !== undefined && assets.has(coverPath) ? coverPath : undefined;
  const coverPage = findCoverPage(
    documents,
    [toc.coverPage, opf.coverPage].map((path) => path !== undefined && archive.find(path)),
    coverImage,
  );
  const chapters = documents.filter((document) => document !== coverPage);
  rejectUnreadable(chapters);

  const numbers = new Map(chapters.map(({ file }, index) => [file.path, index]));
  const bookToc = toBookToc(toc.entries, numbers);
  const titles = chapterTitles(bookToc);
  const coverId = coverImage ?? (coverPage && onlyImageOf(coverPage.doc));
  return {
    book: {
      title: opf.title ?? "",
      language: language ?? UNKNOWN_LANGUAGE,
      metadata: opf.metadata,
      chapters: chapters.map(({ doc, title }, index) => ({
        title: titles.get(index) ?? title ?? firstHeadingOf(doc),
        doc,
      })),
      assets: [...assets.values()],
      ...(coverId !== undefined && { coverId }),
      ...(bookToc.length > 0 && { toc: bookToc }),
    },
    ...limitWarnings([
      ...assetWarnings,
      ...toc.warnings,
      { code: "chapter-missing", count: spine.missing },
      { code: "language-unknown", count: language === undefined ? 1 : 0 },
      { code: "page-direction-removed", count: opf.isRightToLeft ? 1 : 0 },
      ...chapterWarnings(archive, opf, chapters),
    ]),
  };
}

/** BCP 47 의 「정해지지 않음」. 태그가 아니면 내보내기가 실패하고, 짐작해 적으면 틀린 책이 된다. */
const UNKNOWN_LANGUAGE = "und";

function readLanguage(written: string | undefined): string | undefined {
  try {
    return languageTag(written ?? "");
  } catch {
    // 태그가 아니다.
  }
}

/** 읽은 챕터가 하나도 없으면 책을 거절한다. 크기 때문이면 작가가 문서를 나눠 다시 올릴 수 있어 따로 알린다. */
function rejectUnreadable(chapters: readonly SpineDocument[]): void {
  if (chapters.some(({ isFailed }) => !isFailed)) {
    return;
  }
  const isTooLarge = ({ warnings }: SpineDocument) =>
    warnings.some(({ code }) => code === "chapter-too-large");
  throw new EpubError(
    chapters.length > 0 && chapters.every(isTooLarge) ? "chapters-too-large" : "no-chapters",
  );
}

/** 본문 전체의 상한(docs/REQUIREMENTS.md §7.2). 빈 태그만 채운 챕터 수천 개는 압축을 푼 크기의 60배로 메모리를 쓴다. */
const MAX_TEXT_LENGTH = 100_000_000;

function readDocuments(files: readonly ArchiveFile[], context: BookContext): SpineDocument[] {
  let remaining = MAX_TEXT_LENGTH;
  return files.map((file) => {
    const document = readSpineDocument(file, context);
    remaining -= JSON.stringify(document.doc).length;
    if (remaining < 0) {
      throw new EpubError("text-too-large");
    }
    return document;
  });
}

/**
 * 표지 이미지만 있는 페이지. 표지는 `coverId` 로 남으므로 챕터로 만들지 않는다. 만들면 내보내고 다시 가져올 때마다 챕터가 는다.
 *
 * 표지라고 적지 않은 책도 많다(Project Gutenberg). 그런 책은 첫 문서에 표지 이미지만 있을 때 표지 페이지로 본다. OPF 의 표지와
 * 다른 그림을 보여 주는 페이지는 빼면 그 그림이 사라지므로 챕터로 남긴다.
 */
function findCoverPage(
  documents: readonly SpineDocument[],
  declared: readonly (ArchiveFile | false | undefined)[],
  coverImage: string | undefined,
): SpineDocument | undefined {
  return documents.find(({ file, doc }, index) => {
    const image = onlyImageOf(doc);
    return coverImage === undefined
      ? image !== undefined && declared.includes(file)
      : image === coverImage && (index === 0 || declared.includes(file));
  });
}

/** 스파인의 파일. 목차 문서는 챕터가 아니고, 같은 파일을 두 번 적은 것은 한 번만 읽는다. */
function readSpine(archive: Archive, { spine, toc, omittedSpineItems }: OpfContents) {
  const found = spine.map((path) => archive.find(path));
  const files = new Set(found.filter((file) => file !== undefined));
  const tocFile = toc && archive.find(toc.path);
  if (tocFile) {
    files.delete(tocFile);
  }
  return {
    files: [...files],
    missing: omittedSpineItems + found.filter((file) => file === undefined).length,
  };
}

function chapterWarnings(
  archive: Archive,
  opf: OpfContents,
  chapters: readonly SpineDocument[],
): BookWarning[] {
  const filesOf = (paths: readonly string[]) => new Set(paths.map((path) => archive.find(path)));
  const fixed = filesOf(opf.fixedLayout);
  const overlaid = filesOf(opf.mediaOverlays);
  const scripted = filesOf(opf.scripted);
  const countIn = (files: ReadonlySet<ArchiveFile | undefined>, file: ArchiveFile) =>
    files.has(file) ? 1 : 0;

  const isAllFixed = chapters.every(({ file }) => fixed.has(file));
  return [
    { code: "fixed-layout-removed", count: isAllFixed ? 1 : 0 },
    ...chapters.flatMap(({ file, warnings }, chapter): BookWarning[] => {
      const hasScriptWarning = warnings.some(({ code }) => code === "script-removed");
      return [
        ...warnings,
        // `scripted` 라고만 적고 스크립트가 없는 문서도 있다.
        { code: "script-removed" as const, count: hasScriptWarning ? 0 : countIn(scripted, file) },
        { code: "media-overlay-removed" as const, count: countIn(overlaid, file) },
        { code: "fixed-layout-removed" as const, count: isAllFixed ? 0 : countIn(fixed, file) },
      ].map((warning) => ({ ...warning, chapter }));
    }),
  ];
}
