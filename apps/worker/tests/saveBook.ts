// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { buffer } from "node:stream/consumers";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Book, BookAsset, BookTocEntry } from "@epub/epub";
import type { World } from "./world.js";

type StoredToc = Doc<"tocs">["entries"];

/** 읽은 책을 저장한다. 가져오기가 하듯 본문의 이미지 이름을 에셋의 id 로 바꾼다. */
export async function saveBook(
  world: World,
  { title, language, metadata, chapters, assets, coverId, toc }: Book,
): Promise<void> {
  const ids = new Map<string, Id<"assets">>();
  for (const asset of assets) {
    // biome-ignore lint/performance/noAwaitInLoops: 가짜 데이터베이스는 mutation 을 하나씩 돌린다
    ids.set(asset.id, await saveAsset(world, asset, asset.id === coverId));
  }
  const chapterIds: Id<"chapters">[] = [];
  for (const chapter of chapters) {
    const doc = JSON.parse(JSON.stringify(chapter.doc), (key, value: unknown) =>
      key === "src" ? ids.get(value as string) : value,
    ) as object;
    // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 챕터의 순서다
    chapterIds.push(await world.addChapter(chapter.title, doc));
  }
  const coverAssetId = ids.get(coverId ?? "") ?? null;
  await world.saveProject({ title, language, metadata, coverAssetId });
  if (toc !== undefined) {
    await world.setToc(flatten(toc, chapterIds));
  }
}

async function saveAsset(world: World, { mediaType, data }: BookAsset, isCover: boolean) {
  const bytes = typeof data === "function" ? await buffer(data()) : data;
  const kind = mediaType.startsWith("font/") ? "font" : "image";
  return await world.addAsset(isCover ? "cover" : kind, mediaType, bytes);
}

const flatten = (
  toc: readonly BookTocEntry[],
  chapterIds: readonly Id<"chapters">[],
  depth = 0,
): StoredToc =>
  toc.flatMap(({ title, chapter, children }) => {
    const chapterId = chapter === undefined ? undefined : chapterIds[chapter];
    return [
      { depth, title, ...(chapterId !== undefined && { chapterId }) },
      ...flatten(children, chapterIds, depth + 1),
    ];
  });
