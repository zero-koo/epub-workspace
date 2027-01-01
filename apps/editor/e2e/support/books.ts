import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { looksOf } from "../../src/features/bookColor/palette.js";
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

/** 도형 표지의 모양은 스물일곱 가지다. 이만큼 만들고도 없을 확률은 만의 하나보다 작다. */
const MAX_TRIES = 300;

/**
 * 도형 표지가 정한 모양인 책을 만든다. 색과 도형은 서버가 짓는 id 에서 나오므로 나올 때까지 만들고 나머지는 버린다.
 * 기준 그림처럼 돌릴 때마다 같아야 하는 곳에만 쓴다.
 */
export async function seedBookLooking(
  author: Pick<Author, "convex">,
  looks: ReturnType<typeof looksOf>,
  title: string,
): Promise<Id<"projects">> {
  for (let count = 0; count < MAX_TRIES; count++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 나온 것을 보고 다시 만든다
    const { projectId } = await seedBook(author, { title });
    const { color, shape } = looksOf(projectId);
    if (color === looks.color && shape === looks.shape) {
      return projectId;
    }
    await author.convex.mutation(api.trash.move, { projectId });
    await author.convex.mutation(api.trash.purgeNow, { projectId });
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  throw new Error("정한 모양의 책이 나오지 않았다");
}
