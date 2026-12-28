/** 단위 테스트가 쓰는 가짜 탭과 서버. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { CHAPTER_SCHEMA_VERSION, type ChapterDoc } from "@epub/chapter";
import { ConvexError } from "convex/values";
import type { Draft } from "./draft.js";
import type { RecoveryServer } from "./server.js";
import type { Tabs } from "./tabs.js";

export const USER = "u" as Id<"users">;
export const BOOK = "p" as Id<"projects">;
export const CHAPTER = "c" as Id<"chapters">;

export const paragraph = (text: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

export const draftOf = (text: string, given: Partial<Draft> = {}): Draft => ({
  ...{ userId: USER, chapterId: CHAPTER, projectId: BOOK, tabId: "dead" },
  ...{ bookTitle: "봄밤", language: "ko", title: "1화", isTitleUnsaved: false },
  doc: JSON.stringify(paragraph(text)),
  docSchemaVersion: CHAPTER_SCHEMA_VERSION,
  ...{ baseVersion: 1, writtenAt: Date.now() },
  ...given,
});

export const fakeTabs = (...live: string[]): Tabs => ({
  id: "mine",
  claim: async () => await Promise.resolve(),
  live: async () => await Promise.resolve(new Set(["mine", ...live])),
  whenGone: () => () => undefined,
});

interface StoredChapter {
  projectId: Id<"projects">;
  title: string;
  isDraft: boolean;
  doc: string;
  version: number;
}

export const notFound = () => new ConvexError({ code: "not-found" });

/** 버전과 이미지를 지키는 가짜 서버. */
export class FakeServer implements RecoveryServer {
  readonly books = new Map<string, { title: string; language: string }>([
    [BOOK, { title: "봄밤", language: "ko" }],
  ]);
  readonly chapters = new Map<string, StoredChapter>([
    [
      CHAPTER,
      {
        ...{ projectId: BOOK, title: "1화", isDraft: false, version: 1 },
        doc: JSON.stringify(paragraph("서버의 글")),
      },
    ],
  ]);
  /** 직접 저장이 밀어낸 글. */
  readonly kept: string[] = [];
  readonly images = new Set<string>();
  readonly memos: string[] = [];
  online = true;
  /** 저장하기 바로 앞에 끼어드는 일. */
  beforeSave: (() => void) | null = null;
  /** 다음 챕터 만들기가 던질 것. */
  createFailure: Error | null = null;
  /** 본문을 거절할 코드. */
  rejects: ((doc: string) => string | null) | null = null;

  readonly #check = (doc: string) => {
    const code = this.rejects?.(doc) ?? null;
    if (code !== null) {
      throw new ConvexError({ code });
    }
    const sources = [...doc.matchAll(/"src":"(?<src>[^"]+)"/gu)].flatMap(
      ({ groups }) => groups?.src ?? [],
    );
    const ids = sources.filter((src) => !this.images.has(src));
    if (ids.length > 0) {
      throw new ConvexError({ code: "image-not-found", ids });
    }
  };

  readonly isOnline = () => this.online;
  readonly getBody = async (chapterId: string) => {
    const chapter = await Promise.resolve(this.chapters.get(chapterId));
    return chapter !== undefined && this.books.has(chapter.projectId)
      ? { doc: chapter.doc, docSchemaVersion: CHAPTER_SCHEMA_VERSION, version: chapter.version }
      : null;
  };
  readonly getTitles = async (projectId: string) =>
    await Promise.resolve(
      this.books.has(projectId)
        ? new Map(
            [...this.chapters]
              .filter(([, chapter]) => chapter.projectId === projectId)
              .map(([id, { title }]) => [id as Id<"chapters">, title]),
          )
        : null,
    );
  readonly saveManual: RecoveryServer["saveManual"] = async (edit) => {
    await Promise.resolve();
    this.beforeSave?.();
    const chapter = this.chapters.get(edit.chapterId);
    if (chapter === undefined) {
      throw notFound();
    }
    if (chapter.version !== edit.baseVersion) {
      return { stale: true, version: chapter.version };
    }
    this.#check(edit.doc);
    this.kept.push(chapter.doc);
    this.memos.push(edit.memo);
    chapter.doc = edit.doc;
    chapter.version += 1;
    return { stale: false, version: chapter.version };
  };
  readonly rename = async (chapterId: string, title: string) => {
    await Promise.resolve();
    const chapter = this.chapters.get(chapterId);
    if (chapter !== undefined) {
      chapter.title = title;
    }
  };
  readonly createChapter: RecoveryServer["createChapter"] = async (chapter) => {
    await Promise.resolve();
    if (this.createFailure !== null) {
      throw this.createFailure;
    }
    this.#check(chapter.doc);
    const id = `new-${this.chapters.size}` as Id<"chapters">;
    this.chapters.set(id, { ...chapter, version: 1 });
    return id;
  };
  readonly createBook: RecoveryServer["createBook"] = async (book) => {
    await Promise.resolve();
    const id = `book-${this.books.size}` as Id<"projects">;
    this.books.set(id, book);
    return id;
  };
}
