/** 책 전체의 본문에서 찾기(docs/SCREENS.md §9.8). 글을 칠 때마다 서버에 묻지 않고 받아 둔 본문에서 찾는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useMemo } from "react";
import type { BookSession } from "../../contracts.js";
import type { StoredBody } from "../writing/body.js";
import type { BookBodies } from "../writing/bookBodies.js";
import {
  type OpenResult,
  oncePerBody,
  type ReadBody,
  type ScanProgress,
  useBookScan,
} from "../writing/bookScan.js";
import { blocksIn, type Place, placesIn } from "./places.js";

type ChapterId = Id<"chapters">;

const blocksOf = oncePerBody(blocksIn);

/** 챕터 하나에서 찾은 것. */
export interface FoundChapter {
  chapterId: ChapterId;
  title: string;
  places: readonly Place[];
  /** 찾은 본문. 열려 있는 챕터는 편집기의 글에서 찾으므로 `null` 이다. */
  body: StoredBody | null;
}

export interface BookSearch extends ScanProgress {
  /** 찾은 말이 있는 챕터. 책의 순서대로다. */
  found: FoundChapter[];
}

interface BookSearchOptions {
  store: BookBodies;
  book: BookSession;
  /** 아직 받지 못했으면 `undefined` 다. */
  chapters: readonly { _id: ChapterId; title: string }[] | undefined;
  open: OpenResult<readonly Place[]> | null;
  /** `queryFrom` 이 준 것이다. */
  query: string;
  /** 꺼져 있으면 책을 읽지도 찾지도 않는다. */
  isOn: boolean;
}

export function useBookSearch({ query, ...options }: BookSearchOptions): BookSearch {
  const read = useMemo<ReadBody<readonly Place[]> | null>(
    () =>
      query === ""
        ? null
        : (body) => {
            const blocks = blocksOf(body);
            return blocks && placesIn(blocks, query);
          },
    [query],
  );
  const { chapters, ...progress } = useBookScan({ ...options, read, readName: query });
  return {
    ...progress,
    found: chapters.flatMap(({ chapter: { _id: chapterId, title }, result: places, body }) =>
      places === null || places.length === 0 ? [] : [{ chapterId, title, places, body }],
    ),
  };
}
