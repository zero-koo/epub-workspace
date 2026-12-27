import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import type { Author } from "./authors.js";

export interface SeededChapter {
  title: string;
  /** 적지 않으면 빈 챕터다. */
  doc?: ChapterDoc;
}

export interface SeededBook {
  projectId: Id<"projects">;
  /** 받은 순서대로다. */
  chapterIds: Id<"chapters">[];
}

/** 문단마다 글 하나인 본문. */
export const paragraphs = (first: string, ...rest: string[]): ChapterDoc => {
  const paragraph = (text: string) =>
    ({ type: "paragraph", content: [{ type: "text", text }] }) as const;
  return { type: "doc", content: [paragraph(first), ...rest.map(paragraph)] };
};

/** 책 하나와 챕터를 화면을 거치지 않고 만든다. 이미지가 든 본문은 `seedImage` 로 올린 뒤 `chapters.save` 로 저장한다. */
export async function seedBook(
  { convex }: Pick<Author, "convex">,
  { title = "시험용 책", chapters = [] }: { title?: string; chapters?: SeededChapter[] } = {},
): Promise<SeededBook> {
  const projectId = await convex.mutation(api.projects.create, { title, language: "ko" });
  const chapterIds: Id<"chapters">[] = [];
  for (const chapter of chapters) {
    // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 책의 순서다
    const chapterId = await convex.mutation(api.chapters.create, {
      projectId,
      title: chapter.title,
    });
    if (chapter.doc !== undefined) {
      const doc = JSON.stringify(chapter.doc);
      await convex.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });
    }
    chapterIds.push(chapterId);
  }
  return { projectId, chapterIds };
}
