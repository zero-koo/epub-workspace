import type { BookTocEntry } from "../book.js";
import { readCoverPage, readToc, type TocSource } from "../nav/reader.js";
import { isNonEmpty, type TocEntry } from "../nav/toc.js";
import type { OpfContents } from "../opf/read.js";
import { type Archive, type ArchiveFile, readText } from "./archive.js";
import type { BookWarning } from "./warnings.js";

/** 아카이브 안 경로로 가리키는 목차와, 거기서 알게 된 것. */
export interface FoundToc {
  /** 없거나 쓸 수 없으면 비어 있다. */
  entries: readonly TocEntry[];
  /** 랜드마크가 가리키는 표지 페이지의 경로. */
  coverPage: string | undefined;
  warnings: BookWarning[];
}

export function findToc(
  archive: Archive,
  { toc }: Pick<OpfContents, "toc">,
  spine: readonly ArchiveFile[],
): FoundToc {
  if (toc === undefined) {
    return { entries: [], coverPage: undefined, warnings: [] };
  }
  const file = archive.find(toc.path);
  const xml = file && readText(file)?.text;
  // 목차가 저를 가리키는 항목은 끊어진 것이 아니라 챕터가 아닌 것이다.
  const documents = [...(file ? [file] : []), ...spine].map(({ path }) => ({ path, title: "" }));
  if (file === undefined || xml === undefined || !isNonEmpty(documents)) {
    return { entries: [], coverPage: undefined, warnings: [{ code: "toc-unusable", count: 1 }] };
  }
  const source: TocSource = { path: file.path, xml };
  const read = readToc(source, documents);
  const isUnusable = read.warnings.some(({ code }) => code === "unusable-toc");
  return {
    entries: isUnusable ? [] : read.toc,
    coverPage: readCoverPage(source),
    // 끊어진 항목의 제목은 원고라 수만 옮긴다.
    warnings: [
      { code: "toc-unusable", count: isUnusable ? 1 : 0 },
      {
        code: "toc-link-broken",
        count: read.warnings.filter(({ code }) => code === "broken-link").length,
      },
    ],
  };
}

/** 경로 대신 챕터 번호로 가리키게 한다. 표지 페이지처럼 챕터가 되지 않은 문서의 항목은 뺀다. */
export function toBookToc(
  entries: readonly TocEntry[],
  chapters: ReadonlyMap<string, number>,
): BookTocEntry[] {
  return entries.flatMap(({ title, target, children: below }) => {
    const chapter = target && chapters.get(target.path);
    const children = toBookToc(below, chapters);
    if (chapter !== undefined) {
      return [{ title, chapter, children }];
    }
    return children.length > 0 ? [{ title, children }] : [];
  });
}

/** 챕터마다 목차에서 처음 가리킨 항목의 제목. */
export function chapterTitles(toc: readonly BookTocEntry[]): ReadonlyMap<number, string> {
  const titles = new Map<number, string>();
  const visit = ({ title, chapter, children }: BookTocEntry) => {
    if (chapter !== undefined && title !== "" && !titles.has(chapter)) {
      titles.set(chapter, title);
    }
    for (const child of children) {
      visit(child);
    }
  };
  for (const entry of toc) {
    visit(entry);
  }
  return titles;
}
