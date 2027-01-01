import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useConvex } from "convex/react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { formatDay } from "../../lib/format.js";

export type Version = Doc<"chapterVersions">;

/** 한 번에 받는 수(docs/SCREENS.md §12). */
const PAGE_SIZE = 50;

const SOURCE_LABELS: Record<Version["source"], string> = {
  autosave: "자동 저장",
  manual: "직접 저장",
  import: "가져온 첫 본문",
  "pre-import-overwrite": "가져오기 전",
  "pre-replace": "찾아 바꾸기 전",
};

export const sourceLabel = ({ source, memo }: Pick<Version, "source" | "memo">): string =>
  source === "manual" && memo !== undefined ? "직접 저장 · 메모" : SOURCE_LABELS[source];

export interface Day {
  label: string;
  versions: Version[];
}

/** 최신 것부터 온 기록을 저장한 날로 묶는다. */
export function byDay(versions: readonly Version[], now: number): Day[] {
  const days: Day[] = [];
  for (const version of versions) {
    const label = formatDay(version.savedAt, now);
    const last = days.at(-1);
    if (last?.label === label) {
      last.versions.push(version);
    } else {
      days.push({ label, versions: [version] });
    }
  }
  return days;
}

interface Pages {
  /** 최신 것부터. 첫째가 현재다. */
  versions: readonly Version[];
  /** 다음에 받을 쪽. 처음은 `null` 이다. */
  cursor: string | null;
  isDone: boolean;
  status: "loading" | "failed" | "idle";
}

export interface VersionPages extends Pages {
  /** 다음 쪽을 받는다. 실패했으면 같은 쪽을 다시 받는다. */
  loadNext: () => Promise<void>;
  /** 처음부터 다시 받는다. 올 때까지, 못 받으면 그 뒤에도 앞의 목록을 둔다. */
  refresh: () => Promise<"loaded" | "failed">;
}

const START: Pages = { versions: [], cursor: null, isDone: false, status: "loading" };

/**
 * 챕터의 버전 기록. 구독하지 않는다. 창을 연 동안 다른 곳에서 저장해도 목록이 저절로 바뀌지 않아야, 작가가 본 「현재」
 * 가 복원의 기준이 된다.
 */
export function useVersions(chapterId: Id<"chapters">, isReady: boolean): VersionPages {
  const convex = useConvex();
  const [pages, setPages] = useState(START);
  /** 늦게 온 옛 답을 버린다. */
  const turn = useRef(0);

  const load = async (from: Pages): Promise<"loaded" | "failed"> => {
    turn.current += 1;
    const mine = turn.current;
    const settle = (next: Pages) => {
      if (mine === turn.current) {
        setPages(next);
      }
    };
    setPages({ ...from, status: "loading" });
    try {
      const { page, isDone, continueCursor } = await convex.query(api.chapterOps.listVersions, {
        chapterId,
        paginationOpts: { numItems: PAGE_SIZE, cursor: from.cursor },
      });
      const versions = from.cursor === null ? page : [...from.versions, ...page];
      settle({ versions, isDone, cursor: continueCursor, status: "idle" });
      return "loaded";
    } catch {
      settle({ ...from, status: "failed" });
      return "failed";
    }
  };
  const refresh = async () => await load({ ...START, versions: pages.versions });

  const first = useEffectEvent(refresh);
  useEffect(() => {
    if (isReady) {
      void first();
    }
  }, [isReady]);

  return { ...pages, refresh, loadNext: async () => void (await load(pages)) };
}
