/** 이 기기에 남기는 글 하나(docs/SCREENS.md §9.6). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, ChapterError, migrateChapter, validateShape } from "@epub/chapter";

/** 기록은 작가, 챕터, 탭마다 하나다. */
export interface DraftKey {
  userId: Id<"users">;
  chapterId: Id<"chapters">;
  /** 이 글을 쓴 탭. */
  tabId: string;
}

export interface Draft extends DraftKey {
  projectId: Id<"projects">;
  /** 책의 제목과 언어는 새 책으로 되살릴 때 쓴다. */
  bookTitle: string;
  language: string;
  title: string;
  /** 제목도 서버에 가지 못했다. */
  isTitleUnsaved: boolean;
  /** 편집기의 글을 그대로 적은 JSON. 서버가 받지 않는 글(너무 긴 챕터)도 있다. */
  doc: string;
  docSchemaVersion: number;
  /** 이 글이 바탕으로 삼은 서버의 버전 번호. */
  baseVersion: number;
  writtenAt: number;
}

export interface DraftBody {
  doc: ChapterDoc;
  /** 서버가 받을 모양이다. 아니면 편집기에서 고친 뒤에만 저장된다. */
  isValid: boolean;
}

/** 이 화면보다 새 버전에서 쓴 글이면 `newer-schema-version` 을 던진다(ADR-0015). */
export function readDraft({ doc, docSchemaVersion }: Draft): DraftBody {
  const migrated = migrateChapter(JSON.parse(doc), docSchemaVersion);
  try {
    return { doc: validateShape(migrated), isValid: true };
  } catch (error) {
    if (error instanceof ChapterError) {
      return { doc: migrated as ChapterDoc, isValid: false };
    }
    throw error;
  }
}

/** 서버가 받는 챕터 제목의 길이(docs/REQUIREMENTS.md §7.2). */
const MAX_TITLE_CHARACTERS = 300;
const OTHER = " (다른 글)";
const UNTITLED = "제목 없음";

const cut = (text: string, length: number): string => Array.from(text).slice(0, length).join("");

export const fitTitle = (title: string): string => cut(title, MAX_TITLE_CHARACTERS);
export const shownTitle = (title: string): string => (title.trim() === "" ? UNTITLED : title);

/** 원래 챕터와 나란히 둘 새 챕터의 제목. */
export const otherTitle = (title: string): string =>
  cut(shownTitle(title), MAX_TITLE_CHARACTERS - OTHER.length) + OTHER;
