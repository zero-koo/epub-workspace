import { api } from "@epub/backend/convex/_generated/api.js";
import { type ChapterDoc, ChapterError } from "@epub/chapter";
import { useConvex } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { readBody } from "../writing/body.js";
import type { ComparedNode, Comparison } from "./compare/compare.js";
import { compareAside } from "./compare/compareAside.js";
import type { Version } from "./versions.js";

/** ↑↓ 를 누르고 있는 동안 지나가는 기록의 본문은 받지 않는다. */
const PAUSE_MS = 100;

export type ShownText =
  | { kind: "loading" }
  | { kind: "failed" | "newer" }
  | {
      kind: "ready";
      doc: ChapterDoc | ComparedNode;
      /** 지금 글과 견줬을 때만 있다. */
      changes: Pick<Comparison, "places" | "hasRestyled"> | null;
    };

/**
 * 고른 기록의 본문. `now` 를 주면 그 글과 다른 곳을 함께 적는다. 견주는 동안에는 견주기 전의 본문이 남는다.
 * `attempt` 가 바뀌면 다시 받는다.
 */
export function useShownText(
  selected: Version | undefined,
  now: Version | null,
  attempt: number,
): ShownText {
  const convex = useConvex();
  const [shown, setShown] = useState<{ of: string; text: ShownText } | null>(null);
  const of = `${selected?._id}${attempt}`;
  /** 저장한 본문은 바뀌지 않는다. 지금 보는 둘만 둔다. */
  const bodies = useRef(new Map<string, ChapterDoc>());

  useEffect(() => {
    if (selected === undefined) {
      return;
    }
    const leaving = new AbortController();
    const load = async ({ _id: versionId, version }: Version): Promise<ChapterDoc> => {
      const kept = bodies.current.get(versionId);
      if (kept !== undefined) {
        return kept;
      }
      const stored = await convex.query(api.chapterOps.getVersionBody, { versionId });
      return readBody({ ...stored, version });
    };
    const show = async (): Promise<ShownText> => {
      try {
        if (now === null) {
          const doc = await load(selected);
          bodies.current.set(selected._id, doc);
          return { kind: "ready", doc, changes: null };
        }
        const [before, after] = await Promise.all([load(selected), load(now)]);
        leaving.signal.throwIfAborted();
        bodies.current = new Map([
          [selected._id, before],
          [now._id, after],
        ]);
        const { doc, ...changes } = await compareAside(before, after, leaving.signal);
        return { kind: "ready", doc, changes };
      } catch (error) {
        const isNewer = error instanceof ChapterError && error.code === "newer-schema-version";
        return { kind: isNewer ? "newer" : "failed" };
      }
    };
    const timer = setTimeout(async () => {
      const text = await show();
      if (!leaving.signal.aborted) {
        setShown({ of, text });
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      leaving.abort();
    };
  }, [convex, selected, now, of]);

  return shown?.of === of ? shown.text : { kind: "loading" };
}
