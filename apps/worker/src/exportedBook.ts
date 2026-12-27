/** 시작한 시점의 책을 Convex 에서 읽어 `buildEpub` 에 줄 모양으로 만든다(docs/ARCHITECTURE.md §10.2). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterNode, migrateChapter, validateShape } from "@epub/chapter";
import {
  type Book,
  type BookAsset,
  type BookChapter,
  bookIdentifier,
  type buildEpub,
  nestToc,
} from "@epub/epub";
import { api, codeOf, type Job } from "./job.js";
import { WorkerError } from "./workerError.js";

/** 주소를 한 번에 받는 수. 백엔드의 한도와 같다. */
const URL_BATCH = 100;

/** 에셋이 없거나, Blob 이 거절했거나, 제한 시간 안에 다 오지 않았다. */
export class AssetUnavailable extends WorkerError {
  override readonly name = "AssetUnavailable";

  constructor() {
    super("asset-unavailable");
  }
}

export async function readBook(
  job: Job,
  assetTimeoutMs: number,
): Promise<{ book: Book; options: Parameters<typeof buildEpub>[1] }> {
  const { projectId, modifiedAt, coverAssetId, fontAssetIds, toc, ...rest } = await job.query(
    api.exportJob.readBook,
    {},
  );
  const chapters = await readChapters(job);
  const images = chapters.flatMap(({ doc }) => [...imagesIn(doc)]);
  const assetIds = new Set([
    ...(coverAssetId === null ? [] : [coverAssetId]),
    ...(images as Id<"assets">[]),
    ...fontAssetIds,
  ]);
  return {
    book: {
      ...rest,
      chapters,
      assets: await findAssets(job, [...assetIds], assetTimeoutMs),
      ...(coverAssetId !== null && { coverId: coverAssetId }),
      ...(toc !== null && { toc: nestToc(toc) }),
    },
    options: { identifier: bookIdentifier(projectId), modifiedAt },
  };
}

async function readChapters(job: Job): Promise<BookChapter[]> {
  const chapters: BookChapter[] = [];
  let from: number | null = 0;
  while (from !== null) {
    // biome-ignore lint/performance/noAwaitInLoops: 받은 자리에서 이어 읽는다
    const page: { chapters: StoredChapter[]; next: number | null } = await job.query(
      api.exportJob.readChapters,
      { from },
    );
    chapters.push(...page.chapters.map(openChapter));
    from = page.next;
  }
  return chapters;
}

interface StoredChapter {
  title: string;
  doc: string;
  docSchemaVersion: number;
}

const openChapter = ({ title, doc, docSchemaVersion }: StoredChapter): BookChapter => ({
  title,
  doc: validateShape(migrateChapter(JSON.parse(doc), docSchemaVersion)),
});

export function* imagesIn(node: ChapterNode): Generator<string> {
  if (node.type === "image") {
    yield node.attrs.src;
  }
  for (const child of ("content" in node && node.content) || []) {
    yield* imagesIn(child);
  }
}

/** 주소만 받아 두고 바이트는 `buildEpub` 이 하나씩 부를 때 읽는다. */
async function findAssets(
  job: Job,
  assetIds: Id<"assets">[],
  timeoutMs: number,
): Promise<BookAsset[]> {
  const assets: BookAsset[] = [];
  for (let start = 0; start < assetIds.length; start += URL_BATCH) {
    const batch = assetIds.slice(start, start + URL_BATCH);
    // biome-ignore lint/performance/noAwaitInLoops: 함께 부르면 이미지가 많은 책 하나가 Convex 의 action 을 여럿 차지한다
    const found = await job
      .action(api.exportJob.getAssetUrls, { assetIds: batch })
      .catch((error: unknown) => {
        throw codeOf(error) === "not-found" ? new AssetUnavailable() : error;
      });
    for (const { assetId: id, mediaType, url } of found) {
      assets.push({ id, mediaType, data: () => download(url, job.signal, timeoutMs) });
    }
  }
  return assets;
}

async function* download(
  url: string,
  jobSignal: AbortSignal,
  timeoutMs: number,
): AsyncGenerator<Uint8Array> {
  try {
    const { ok, body } = await fetch(url, {
      signal: AbortSignal.any([jobSignal, AbortSignal.timeout(timeoutMs)]),
      redirect: "error",
    });
    if (!(ok && body)) {
      throw new AssetUnavailable();
    }
    yield* body;
  } catch {
    // 작업의 시간이 다 된 것은 이 에셋의 잘못이 아니다.
    jobSignal.throwIfAborted();
    // biome-ignore lint/style/useErrorCause: 원인에 서명 주소가 있을 수 있다
    throw new AssetUnavailable();
  }
}
