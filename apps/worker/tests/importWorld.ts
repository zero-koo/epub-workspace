/** 작가가 파일을 올리고, 작업자가 가져오고, 저장된 책을 다시 읽는 것. */

import { internal } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id, TableNames } from "@epub/backend/convex/_generated/dataModel.js";
import { type Book, nestToc } from "@epub/epub";
import { vi } from "vitest";
import type { ImporterOptions } from "../src/import.js";
import { setUp } from "./world.js";

const HOUR = 60 * 60 * 1000;
const MAX_ROWS = 8192;

export async function setUpImport(importer: Partial<ImporterOptions> = {}) {
  const world = await setUp({ importer });
  const { blob, cleanUp, importing, inDb, settle, projectId: emptyProjectId } = world;
  // 가져오기만 본다.
  await inDb(async ({ db }) => {
    await db.delete("projects", emptyProjectId);
  });

  /** 올리고 시작하는 데까지. */
  const beginImport = async (epub: Uint8Array, requestKey = "파일") => {
    const { importId, uploadUrl } = await importing.request({ byteSize: epub.length, requestKey });
    blob.upload(found(uploadUrl), epub);
    await importing.begin(importId);
    return importId;
  };
  const runImport = async (epub: Uint8Array) => {
    const importId = await beginImport(epub);
    await settle();
    return await importing.get(importId);
  };

  const rows = async <Table extends TableNames>(table: Table): Promise<Doc<Table>[]> =>
    await inDb(async ({ db }) => await db.query(table).take(MAX_ROWS));
  const chaptersInOrder = async () =>
    (await rows("chapters")).toSorted((a, b) => a.position - b.position);

  /** 지우기로 한 것이 모두 사라질 만큼 시간을 보낸 뒤에 남은 행과 파일의 수. */
  const leftovers = async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const { abandoned, files, purge } = internal.cleanup;
    for (const { run } of [abandoned, files, purge]) {
      vi.setSystemTime(Date.now() + 2 * HOUR);
      // biome-ignore lint/performance/noAwaitInLoops: 정리 작업은 차례로 돈다
      await cleanUp(run);
      await settle();
    }
    vi.useRealTimers();
    const tables = ["projects", "files", "assets", "chapters", "chapterBodies", "tocs"] as const;
    const kept = await Promise.all(tables.map(rows));
    return kept.flat().length + blob.files.size;
  };

  /** 저장된 책을 `parseEpub` 의 `Book` 모양으로 읽는다. 에셋의 `id` 만 저장된 것이다. */
  const storedBook = async (): Promise<Book> => {
    const [project, ...others] = await rows("projects");
    if (project === undefined || others.length > 0) {
      throw new Error("책이 하나가 아니다");
    }
    const { title, language, metadata, coverAssetId } = project;
    const chapters = await chaptersInOrder();
    const numbers = new Map(chapters.map(({ _id }, index) => [_id, index]));
    const versions = new Map((await rows("chapterVersions")).map((row) => [row.chapterId, row]));
    const bodies = byId(await rows("chapterBodies"));
    const files = byId(await rows("files"));
    const [toc] = await rows("tocs");
    return {
      ...{ title, language, metadata },
      chapters: chapters.map((chapter) => {
        const { bodyId } = found(versions.get(chapter._id));
        return { title: chapter.title, doc: JSON.parse(found(bodies.get(bodyId)).doc) };
      }),
      assets: (await rows("assets"))
        .filter(({ kind }) => kind !== "source-epub")
        .map(({ _id: id, contentType: mediaType, fileId }) => {
          const { pathname } = found(files.get(fileId));
          return { id, mediaType, data: found(blob.files.get(pathname)).bytes };
        }),
      ...(coverAssetId !== undefined && { coverId: coverAssetId }),
      ...(toc && {
        toc: nestToc(
          toc.entries.map((entry) => {
            const { depth, title: written } = entry;
            if (!("chapterId" in entry)) {
              return { depth, title: found(written) };
            }
            const chapter = found(numbers.get(entry.chapterId));
            // 챕터 제목과 같으면 적혀 있지 않다.
            return { depth, chapter, title: written ?? found(chapters[chapter]).title };
          }),
        ),
      }),
    };
  };

  return { ...world, beginImport, runImport, rows, chaptersInOrder, leftovers, storedBook };
}

const byId = <Row extends { _id: Id<TableNames> }>(all: readonly Row[]) =>
  new Map(all.map((row) => [row._id as Row["_id"], row]));

export function found<Value>(value: Value | null | undefined): Value {
  if (value === null || value === undefined) {
    throw new Error("있어야 할 것이 없다");
  }
  return value;
}
