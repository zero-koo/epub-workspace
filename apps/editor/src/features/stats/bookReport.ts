/** 책 전체의 통계와 내보내기 전에 볼 것(docs/SCREENS.md §9.9). */

import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import type { Node } from "@tiptap/pm/model";
import { isImage } from "../images/placement.js";
import type { ScannedChapter } from "../writing/bookScan.js";
import { type Counts, countsOf } from "./count.js";

export interface ChapterReport {
  counts: Counts;
  /** 설명이 없는 이미지. 챕터의 몇 번째 이미지인지이고 1부터 센다. */
  undescribed: readonly number[];
}

const reported = new WeakMap<Node, ChapterReport>();

/** 챕터 하나를 센다. 같은 문서에는 같은 객체를 준다. */
export function chapterReportOf(doc: Node): ChapterReport {
  let report = reported.get(doc);
  if (report === undefined) {
    const undescribed: number[] = [];
    let images = 0;
    doc.descendants((node) => {
      if (isImage(node)) {
        images += 1;
        if (String(node.attrs.alt).trim() === "") {
          undescribed.push(images);
        }
      }
      return !node.isTextblock;
    });
    report = { counts: countsOf(doc), undescribed };
    reported.set(doc, report);
  }
  return report;
}

export type Chapter = Pick<Doc<"chapters">, "_id" | "title" | "isDraft">;

export interface ReportedChapter {
  chapter: Chapter;
  /** 책의 몇 번째 챕터인지. 1부터 센다. */
  nth: number;
  /** 공백을 포함한 글자 수. 읽을 수 없는 챕터는 `null` 이다. */
  characters: number | null;
}

export interface UndescribedImage {
  chapter: Chapter;
  /** 챕터의 몇 번째 이미지인지. 1부터 센다. */
  nth: number;
}

export interface BookReport {
  characters: number;
  charactersWithoutSpaces: number;
  images: number;
  /** 읽을 수 없어 빼고 센 챕터의 수. */
  unreadable: number;
  chapters: readonly ReportedChapter[];
  /** 가장 긴 챕터의 글자 수. */
  longest: number;
  /** 글도 이미지도 없는 챕터. */
  empty: readonly ReportedChapter[];
  undescribed: readonly UndescribedImage[];
  /** 한 부에서, 또는 부 밖에서 제목이 같은 챕터. 같은 것끼리 붙어 있다. */
  sameTitle: readonly ReportedChapter[];
}

/** `scanned` 는 책의 모든 챕터이고, `partOf` 는 챕터가 든 부의 id 다. */
export function bookReportOf(
  scanned: readonly ScannedChapter<Chapter, ChapterReport>[],
  partOf: ReadonlyMap<Chapter["_id"], string>,
): BookReport {
  const placeInToc = ({ _id, title }: Chapter) =>
    JSON.stringify([partOf.get(_id) ?? null, plainTitle(title)]);
  const sum = (key: "characters" | "charactersWithoutSpaces" | "images") =>
    scanned.reduce((total, { result }) => total + (result?.counts[key] ?? 0), 0);
  const chapters = scanned.map(({ chapter, result }, index) => ({
    ...{ chapter, nth: index + 1 },
    characters: result?.counts.characters ?? null,
  }));
  return {
    characters: sum("characters"),
    charactersWithoutSpaces: sum("charactersWithoutSpaces"),
    images: sum("images"),
    unreadable: scanned.filter(({ result }) => result === null).length,
    chapters,
    longest: chapters.reduce((longest, { characters }) => Math.max(longest, characters ?? 0), 0),
    empty: chapters.filter((_, index) => isEmpty(scanned[index]?.result ?? null)),
    undescribed: scanned.flatMap(({ chapter, result }) =>
      (result?.undescribed ?? []).map((nth) => ({ chapter, nth })),
    ),
    sameTitle: [...Map.groupBy(chapters, ({ chapter }) => placeInToc(chapter)).values()]
      .filter((same) => same.length > 1)
      .flat(),
  };
}

/** 빈칸뿐인 글은 읽는 사람에게 빈 쪽이다. 읽을 수 없는 챕터는 비었는지 알 수 없다. */
const isEmpty = (report: ChapterReport | null): boolean =>
  report?.counts.charactersWithoutSpaces === 0 && report.counts.images === 0;

/** 목차에서 같아 보이는 제목을 같은 글로 만든다. 가져온 제목에는 풀어 쓴 한글이 있다. */
const plainTitle = (title: string): string =>
  title.normalize("NFC").replaceAll(/\s+/gu, " ").trim();
