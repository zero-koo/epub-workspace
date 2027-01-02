/**
 * 내보내기를 시작한 시점의 책(ADR-0011). `exportParts` 를 다루는 곳은 정리 작업 말고 여기 하나다.
 *
 * 본문은 불변이라 버전의 id 만 적는다. 나머지는 도중에 바뀔 수 있어 값을 적는다.
 */

import { ConvexError, getConvexSize, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";
import { getInJob, type JobQueryCtx } from "../jobAccess.js";
import type { exportPartValidator } from "../schema.js";
import { type FlatTocEntry, getToc, toFlatToc } from "./toc.js";

type Part = Infer<typeof exportPartValidator>;
type PartOf<Kind extends Part["kind"]> = Extract<Part, { kind: Kind }>;
type SnapshotChapter = PartOf<"chapters">["chapters"][number];

/** 편집기가 보여 주는 챕터 수와 같다. */
const MAX_CHAPTERS = 8192;
const MAX_FONTS = 1000;
/**
 * 책 하나에 적는 크기. 배포 전체가 1초에 4 MiB 까지 쓴다(ADR-0021). 넘게 적으면 바로 뒤에 작업자를 부르는 action 과 다른
 * 작가의 저장이 거절된다. 8 192챕터면 제목이 평균 80자쯤일 때 찬다.
 */
const MAX_SNAPSHOT_BYTES = 4_000_000;
/**
 * 현재 버전의 행에서 읽는 크기. 한 트랜잭션은 16 MiB 까지 읽고, 제목이 모두 상한인 챕터 8 192개가 약 11 MB, 목차가
 * 1 MiB 다. 버전 행은 하나에 약 300바이트라 메모가 긴 버전이 아주 많을 때만 넘는다.
 */
const MAX_VERSION_BYTES = 3_500_000;
const MAX_VERSION_ROWS = 16_000;
/** 제목이 모두 상한(1 200바이트)이어도 조각 하나가 약 0.7 MB 다. */
const CHAPTERS_PER_PART = 500;

/** 답 하나에 담는 본문의 크기. 넘긴 묶음에서 멈추므로 8 MB 까지 갈 수 있다. */
const BODY_BYTES = 4_000_000;
/** 본문 하나가 1 MB 까지다. 크기는 읽어 봐야 안다. */
const BODY_BATCH = 4;

const tooLarge = () => new ConvexError({ code: "export-too-large" });

/** 지금의 책을 적는다. 넣을 챕터가 없으면 `no-chapters`, 너무 크면 `export-too-large` 다. */
export async function saveSnapshot(
  ctx: MutationCtx,
  { _id: projectId, title, language, metadata, style, coverAssetId }: Doc<"projects">,
  {
    exportId,
    includeDrafts,
    modifiedAt,
  }: { exportId: Id<"exports">; includeDrafts: boolean; modifiedAt: number },
): Promise<void> {
  const chapters = await currentChapters(ctx, projectId);
  if (!chapters.some(({ isDraft }) => includeDrafts || !isDraft)) {
    throw new ConvexError({ code: "no-chapters" });
  }
  const toc = await getToc(ctx, projectId);
  const parts: Part[] = [
    {
      kind: "book",
      modifiedAt,
      title,
      language,
      metadata,
      ...(style !== undefined && { style }),
      ...(coverAssetId !== undefined && { coverAssetId }),
      fonts: await fontsOf(ctx, projectId),
    },
    ...(toc === null ? [] : [{ kind: "toc" as const, entries: toc.entries }]),
  ];
  for (let first = 0; first < chapters.length; first += CHAPTERS_PER_PART) {
    const slice = chapters.slice(first, first + CHAPTERS_PER_PART);
    parts.push({ kind: "chapters", first, chapters: slice });
  }
  if (getConvexSize(parts) > MAX_SNAPSHOT_BYTES) {
    throw tooLarge();
  }
  await Promise.all(
    parts.map(async (part) => await ctx.db.insert("exportParts", { projectId, exportId, part })),
  );
}

async function currentChapters(
  { db }: MutationCtx,
  projectId: Id<"projects">,
): Promise<SnapshotChapter[]> {
  const chapters = await db
    .query("chapters")
    .withIndex("by_project_and_position", (q) => q.eq("projectId", projectId))
    .take(MAX_CHAPTERS + 1);
  if (chapters.length > MAX_CHAPTERS) {
    throw tooLarge();
  }
  // 챕터마다 찾으면 조회 한도(4 096번)를 넘는다. 지운 챕터의 버전도 정리될 때까지 함께 나온다.
  const { page: versions, isDone } = await db
    .query("chapterVersions")
    .withIndex("by_project_and_superseded_at", (q) =>
      q.eq("projectId", projectId).eq("supersededAt", undefined),
    )
    .paginate({
      cursor: null,
      numItems: MAX_VERSION_ROWS,
      maximumBytesRead: MAX_VERSION_BYTES,
    });
  if (!isDone) {
    throw tooLarge();
  }
  const versionIds = new Map(versions.map(({ chapterId, _id }) => [chapterId, _id]));
  return chapters.map(({ _id: chapterId, title, isDraft }) => {
    const versionId = versionIds.get(chapterId);
    if (versionId === undefined) {
      throw new Error(`버전이 없는 챕터: ${chapterId}`);
    }
    return { chapterId, versionId, title, isDraft };
  });
}

async function fontsOf({ db }: MutationCtx, projectId: Id<"projects">) {
  const fonts = await db
    .query("assets")
    .withIndex("by_project_and_kind", (q) => q.eq("projectId", projectId).eq("kind", "font"))
    .take(MAX_FONTS + 1);
  if (fonts.length > MAX_FONTS) {
    throw tooLarge();
  }
  return fonts.map(({ _id: assetId, fileId, contentType }) => ({ assetId, fileId, contentType }));
}

const partsOf = ({ db }: Pick<QueryCtx, "db">, exportId: Id<"exports">, kind: Part["kind"]) =>
  db
    .query("exportParts")
    .withIndex("by_export", (q) => q.eq("exportId", exportId).eq("part.kind", kind));

export async function snapshotBook(
  ctx: Pick<QueryCtx, "db">,
  exportId: Id<"exports">,
): Promise<PartOf<"book">> {
  const row = await partsOf(ctx, exportId, "book").unique();
  if (row?.part.kind !== "book") {
    throw new Error(`책을 적지 않은 내보내기: ${exportId}`);
  }
  return row.part;
}

/** 책에 드는 챕터의 번호로 바꾼 목차. 저장한 목차가 없거나 남는 항목이 없으면 `null` 이다. */
export async function snapshotToc(
  ctx: Pick<QueryCtx, "db">,
  { _id: exportId, options }: Pick<Doc<"exports">, "_id" | "options">,
): Promise<FlatTocEntry[] | null> {
  const row = await partsOf(ctx, exportId, "toc").unique();
  if (row?.part.kind !== "toc") {
    return null;
  }
  const rows = await partsOf(ctx, exportId, "chapters").collect();
  const chapters = rows.flatMap(({ part }) => (part.kind === "chapters" ? part.chapters : []));
  const toc = toFlatToc(row.part.entries, chapters, options);
  return toc.length === 0 ? null : toc;
}

export interface ExportedChapter {
  title: string;
  /** ProseMirror JSON 문자열. */
  doc: string;
  docSchemaVersion: number;
}

/**
 * `from` 번째부터 책에 드는 챕터를 순서대로 준다. `next` 를 다음 `from` 으로 넘기고 `null` 이면 끝이다.
 *
 * 초안만 이어진 곳에서는 챕터가 하나도 없어도 `next` 가 있다.
 */
export async function snapshotChapters(
  ctx: JobQueryCtx,
  { _id: exportId, options }: Pick<Doc<"exports">, "_id" | "options">,
  from: number,
): Promise<{ chapters: ExportedChapter[]; next: number | null }> {
  const first = from - (from % CHAPTERS_PER_PART);
  const row = await ctx.db
    .query("exportParts")
    .withIndex("by_export", (q) =>
      q.eq("exportId", exportId).eq("part.kind", "chapters").eq("part.first", first),
    )
    .unique();
  const listed = row?.part.kind === "chapters" ? row.part.chapters : [];
  const included = await Promise.all(
    listed
      .map((chapter, index) => ({ ...chapter, number: first + index }))
      .filter(({ number, isDraft }) => number >= from && (options.includeDrafts || !isDraft))
      .map(async ({ number, title, versionId }) => {
        const version = await getInJob(ctx, "chapterVersions", versionId);
        return { number, title, version };
      }),
  );

  const chapters: ExportedChapter[] = [];
  let bytes = 0;
  for (let start = 0; start < included.length; start += BODY_BATCH) {
    if (bytes >= BODY_BYTES) {
      return { chapters, next: included[start]?.number ?? null };
    }
    // biome-ignore lint/performance/noAwaitInLoops: 읽은 크기를 보고 멈춘다
    const batch = await Promise.all(
      included.slice(start, start + BODY_BATCH).map(async ({ title, version }) => {
        const { doc } = await getInJob(ctx, "chapterBodies", version.bodyId);
        return { title, doc, docSchemaVersion: version.docSchemaVersion };
      }),
    );
    chapters.push(...batch);
    bytes += batch.reduce((total, { doc }) => total + getConvexSize(doc), 0);
  }
  return {
    chapters,
    next: listed.length === CHAPTERS_PER_PART ? first + CHAPTERS_PER_PART : null,
  };
}
