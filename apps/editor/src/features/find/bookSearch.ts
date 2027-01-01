/** 책 전체의 본문에서 찾기(docs/SCREENS.md §9.8). 글을 칠 때마다 서버에 묻지 않고 받아 둔 본문에서 찾는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { getSchema } from "@tiptap/core";
import type { Node, Schema } from "@tiptap/pm/model";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BookSession } from "../../contracts.js";
import { readBody, type StoredBody } from "../writing/body.js";
import type { BookBodies } from "../writing/bookBodies.js";
import { writingExtensions } from "../writing/extensions/index.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { blocksIn, type Place, type PlacedBlock, placesIn } from "./places.js";

type ChapterId = Id<"chapters">;

/** 한 번에 찾는 시간(ms). 이만큼 쓰면 화면에 자리를 내준다. */
const SLICE = 12;

let schema: Schema | undefined;

/** 열려 있지 않은 챕터의 글을 편집기와 같은 문서로 읽는다. 읽을 수 없으면 던진다. */
export function docOf(body: StoredBody): Node {
  schema ??= getSchema(writingExtensions(createImageUrls(() => Promise.resolve([]))));
  return schema.nodeFromJSON(readBody(body));
}

const read = new WeakMap<StoredBody, PlacedBlock[] | null>();

/** 본문의 글. 이 화면보다 새 편집기에서 썼거나 깨져 읽을 수 없으면 `null` 이다. */
function blocksOf(body: StoredBody): PlacedBlock[] | null {
  let blocks = read.get(body);
  if (blocks === undefined) {
    try {
      blocks = blocksIn(docOf(body));
    } catch {
      // 한 챕터를 읽지 못해도 나머지에서는 찾는다. 몇 챕터를 빼고 찾았는지 화면이 알린다.
      blocks = null;
    }
    read.set(body, blocks);
  }
  return blocks;
}

/** 본문마다 찾은 자리. 읽을 수 없는 본문은 `null` 이다. */
type PlacesByBody = ReadonlyMap<StoredBody, readonly Place[] | null>;

interface Searched {
  query: string;
  places: PlacesByBody;
}

const NONE: PlacesByBody = new Map();

/** `bodies` 에서 `query` 를 찾는다. 아직 찾지 않은 본문은 답에 없다. `query` 는 `queryFrom` 이 준 것이다. */
function usePlacesIn(bodies: readonly StoredBody[], query: string): PlacesByBody {
  const [searched, setSearched] = useState<Searched>({ query: "", places: NONE });
  const latest = useRef(searched);

  useEffect(() => {
    const known = latest.current.query === query ? latest.current.places : NONE;
    const missing = query === "" ? [] : bodies.filter((body) => !known.has(body));
    if (missing.length === 0) {
      return;
    }
    const places = new Map(bodies.flatMap((body) => entryOf(known, body)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const searchOn = (from: number) => {
      const start = performance.now();
      let at = from;
      while (at < missing.length && performance.now() - start < SLICE) {
        const body = missing[at] as StoredBody;
        const blocks = blocksOf(body);
        places.set(body, blocks && placesIn(blocks, query));
        at += 1;
      }
      latest.current = { query, places: new Map(places) };
      setSearched(latest.current);
      if (at < missing.length) {
        timer = setTimeout(searchOn, 0, at);
      }
    };
    timer = setTimeout(searchOn, 0, 0);
    return () => clearTimeout(timer);
  }, [bodies, query]);

  return searched.query === query ? searched.places : NONE;
}

function entryOf(places: PlacesByBody, body: StoredBody): [StoredBody, readonly Place[] | null][] {
  const found = places.get(body);
  return found === undefined ? [] : [[body, found]];
}

/** 챕터 하나에서 찾은 것. */
export interface FoundChapter {
  chapterId: ChapterId;
  title: string;
  places: readonly Place[];
  /** 찾은 본문. 열려 있는 챕터는 편집기의 글에서 찾으므로 `null` 이다. */
  body: StoredBody | null;
}

/** 다 찾은 챕터. 읽을 수 없으면 `places` 가 `null` 이다. */
type SearchedChapter = Omit<FoundChapter, "places"> & { places: readonly Place[] | null };

/** 편집기에 열려 있는 챕터. 저장하기 전의 글도 여기 있다. */
export interface OpenPlaces {
  chapterId: ChapterId;
  places: readonly Place[];
}

export interface BookSearch {
  /** 찾은 말이 있는 챕터. 책의 순서대로다. */
  found: FoundChapter[];
  /** 다 찾은 챕터의 수. */
  searched: number;
  total: number;
  isDone: boolean;
  /** 읽을 수 없어 빼고 찾은 챕터의 수. */
  unreadable: number;
  hasFailed: boolean;
  retry: () => void;
}

/** 글을 치는 동안 서버에 묻지 않고 기다리는 시간(ms). */
const SETTLED_AFTER = 500;
const NO_BODIES: readonly StoredBody[] = [];

interface BookSearchOptions {
  store: BookBodies;
  book: BookSession;
  /** 아직 받지 못했으면 `undefined` 다. */
  chapters: readonly { _id: ChapterId; title: string }[] | undefined;
  open: OpenPlaces | null;
  query: string;
  /** 꺼져 있으면 책을 읽지도 찾지도 않는다. */
  isOn: boolean;
}

export function useBookSearch({
  store,
  book,
  chapters,
  open,
  query,
  isOn,
}: BookSearchOptions): BookSearch {
  const { bodies, isComplete, hasFailed } = useSyncExternalStore(store.subscribe, store.current);
  const openId = open?.chapterId;
  const closed = useMemo(
    () =>
      isOn && chapters !== undefined
        ? chapters.flatMap(({ _id }) => (_id === openId ? [] : (bodies.get(_id) ?? [])))
        : NO_BODIES,
    [isOn, chapters, openId, bodies],
  );
  const places = usePlacesIn(closed, query);
  useFreshBodies({ store, book, chapters, openId, query, isOn });

  const searched = (chapters ?? []).flatMap<SearchedChapter>(({ _id: chapterId, title }) => {
    if (chapterId === openId) {
      return open === null ? [] : [{ chapterId, title, places: open.places, body: null }];
    }
    const body = bodies.get(chapterId);
    const inBody = body && places.get(body);
    return body === undefined || inBody === undefined
      ? []
      : [{ chapterId, title, places: inBody, body }];
  });
  const total = chapters?.length ?? 0;
  return {
    found: searched.filter(
      (chapter): chapter is FoundChapter => chapter.places !== null && chapter.places.length > 0,
    ),
    searched: searched.length,
    unreadable: searched.filter((chapter) => chapter.places === null).length,
    ...{ total, hasFailed },
    isDone: chapters !== undefined && isComplete && searched.length === total,
    retry: () => void store.refresh(),
  };
}

/** 다른 곳에서 저장한 글까지 찾게, 찾을 때마다 바뀐 챕터를 받는다. 바뀐 것이 없으면 빈 답 하나다. */
function useFreshBodies({
  store,
  book,
  chapters,
  openId,
  query,
  isOn,
}: Omit<BookSearchOptions, "open"> & { openId: ChapterId | undefined }): void {
  const [settled, setSettled] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), SETTLED_AFTER);
    return () => clearTimeout(timer);
  }, [query]);
  /** 옮겨 온 챕터의 저장이 끝나면 그 글을 받는다. */
  const unsaved = [...book.statuses]
    .filter(([chapterId, { kind }]) => chapterId !== openId && kind !== "saved")
    .map(([chapterId]) => chapterId)
    .join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: 이 가운데 하나가 바뀌면 다시 받는다
  useEffect(() => {
    if (isOn) {
      void store.refresh();
    }
  }, [store, isOn, settled, chapters, openId, unsaved]);
}
