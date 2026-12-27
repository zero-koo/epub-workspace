import { v } from "convex/values";
import { internal } from "../_generated/api.js";
import type { Doc, Id } from "../_generated/dataModel.js";
import { internalAction, internalQuery } from "../_generated/server.js";
import { record } from "../log.js";

const PAGE = 1000;

interface Drift {
  filesWithoutRow: number;
  rowsWithoutFile: number;
}

interface Page {
  pathnames: string[];
  cursor: string | null;
}

type StoredFile = Pick<Doc<"files">, "byteSize" | "kind" | "pathname" | "projectId">;
interface StoredPage {
  files: StoredFile[];
  cursor: string | null;
}

/**
 * Blob 목록과 `files` 를 견줘 어긋난 수를 기록한다(docs/ARCHITECTURE.md §5.7). 지우지 않는다. 모든 파일을 읽는 김에
 * 종류별 저장량과 가장 큰 프로젝트도 남긴다.
 *
 * 한순간의 사진이 아니라서, 도는 동안 지워진 파일을 어긋난 것으로 셀 수 있다.
 */
export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<Drift> => {
    const missing = new Set<string>();
    const byKind = new Map<StoredFile["kind"], { files: number; bytes: number }>();
    const bytesByProject = new Map<Id<"projects">, number>();
    let cursor: string | null = null;
    do {
      // biome-ignore lint/performance/noAwaitInLoops: 다음 쪽의 커서를 앞의 답에서 얻는다
      const page: StoredPage = await ctx.runQuery(internal.cleanup.drift.storedPage, { cursor });
      for (const { pathname, kind, byteSize, projectId } of page.files) {
        missing.add(pathname);
        const { files, bytes } = byKind.get(kind) ?? { files: 0, bytes: 0 };
        byKind.set(kind, { files: files + 1, bytes: bytes + byteSize });
        if (projectId !== undefined) {
          bytesByProject.set(projectId, (bytesByProject.get(projectId) ?? 0) + byteSize);
        }
      }
      ({ cursor } = page);
    } while (cursor !== null);

    let filesWithoutRow = 0;
    do {
      // biome-ignore lint/performance/noAwaitInLoops: 다음 쪽의 커서를 앞의 답에서 얻는다
      const page: Page = await ctx.runAction(internal.blobStore.list, { cursor });
      for (const pathname of page.pathnames) {
        missing.delete(pathname);
      }
      filesWithoutRow += await ctx.runQuery(internal.cleanup.drift.countWithoutRow, {
        pathnames: page.pathnames,
      });
      ({ cursor } = page);
    } while (cursor !== null);

    const drift = { filesWithoutRow, rowsWithoutFile: missing.size };
    record({ event: "files.drift", ...drift });
    for (const [kind, stored] of byKind) {
      record({ event: "files.stored", kind, ...stored });
    }
    const [largest] = [...bytesByProject].toSorted(([, a], [, b]) => b - a);
    if (largest !== undefined) {
      record({ event: "files.largest_project", projectId: largest[0], bytes: largest[1] });
    }
    return drift;
  },
});

/** Blob 에 있어야 하는 파일. `reserved` 와 `deleting` 은 없을 수도 있다. */
export const storedPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }): Promise<StoredPage> => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("files")
      .withIndex("by_state_and_upload_expires_at", (q) => q.eq("state.kind", "stored"))
      .paginate({ cursor, numItems: PAGE });
    return {
      files: page.map(({ pathname, kind, byteSize, projectId }) => ({
        ...{ pathname, kind, byteSize },
        ...(projectId !== undefined && { projectId }),
      })),
      cursor: isDone ? null : continueCursor,
    };
  },
});

export const countWithoutRow = internalQuery({
  args: { pathnames: v.array(v.string()) },
  handler: async (ctx, { pathnames }): Promise<number> => {
    const hasRow = await Promise.all(
      pathnames.map(async (pathname) => {
        const fileId = ctx.db.normalizeId("files", pathname.replace(/^files\/|\.\w+$/gu, ""));
        return fileId !== null && (await ctx.db.get("files", fileId))?.pathname === pathname;
      }),
    );
    return hasRow.filter((has) => !has).length;
  },
});
