/** 책의 모든 챕터를 읽어 저마다 셈한다(docs/ARCHITECTURE.md §9.7). 찾기와 통계가 쓴다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { getSchema } from "@tiptap/core";
import type { Node, Schema } from "@tiptap/pm/model";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BookSession, SaveStatus } from "../../contracts.js";
import { readBody, type StoredBody } from "./body.js";
import type { BookBodies } from "./bookBodies.js";
import { writingExtensions } from "./extensions/index.js";
import { createImageUrls } from "./imageUrls.js";

type ChapterId = Id<"chapters">;

/** 한 번에 셈하는 시간(ms). 이만큼 쓰면 화면에 자리를 내준다. */
const SLICE = 12;

let schema: Schema | undefined;

/** 열려 있지 않은 챕터의 글을 편집기와 같은 문서로 읽는다. 읽을 수 없으면 던진다. */
export function docOf(body: StoredBody): Node {
  schema ??= getSchema(writingExtensions(createImageUrls(() => Promise.resolve([]))));
  return schema.nodeFromJSON(readBody(body));
}

/** 본문 하나를 셈한다. 읽을 수 없으면 `null` 이다. */
export type ReadBody<Result> = (body: StoredBody) => Result | null;

/** 본문마다 한 번만 읽는다. 이 화면보다 새 편집기에서 썼거나 깨져 읽을 수 없으면 `null` 이다. */
export function oncePerBody<Result>(read: (doc: Node) => Result): ReadBody<Result> {
  const known = new WeakMap<StoredBody, { result: Result | null }>();
  return (body) => {
    let kept = known.get(body);
    if (kept === undefined) {
      try {
        kept = { result: read(docOf(body)) };
      } catch {
        // 한 챕터를 읽지 못해도 나머지는 본다. 몇 챕터를 뺐는지 화면이 알린다.
        kept = { result: null };
      }
      known.set(body, kept);
    }
    return kept.result;
  };
}

type Results<Result> = ReadonlyMap<StoredBody, Result | null>;

interface Done<Result> {
  readName: string;
  results: Results<Result>;
}

const NONE: Results<never> = new Map();

/** `bodies` 를 나눠 셈한다. 아직 셈하지 않은 본문은 답에 없다. */
function useResults<Result>(
  bodies: readonly StoredBody[],
  read: ReadBody<Result> | null,
  readName: string,
): Results<Result> {
  const [done, setDone] = useState<Done<Result>>({ readName: "", results: NONE });
  const latest = useRef(done);

  useEffect(() => {
    const known = latest.current.readName === readName ? latest.current.results : NONE;
    const missing = read === null ? [] : bodies.filter((body) => !known.has(body));
    if (read === null || missing.length === 0) {
      return;
    }
    const results = new Map(bodies.flatMap((body) => entryOf(known, body)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readOn = (from: number) => {
      const start = performance.now();
      let at = from;
      while (at < missing.length && performance.now() - start < SLICE) {
        const body = missing[at] as StoredBody;
        results.set(body, read(body));
        at += 1;
      }
      latest.current = { readName, results: new Map(results) };
      setDone(latest.current);
      if (at < missing.length) {
        timer = setTimeout(readOn, 0, at);
      }
    };
    timer = setTimeout(readOn, 0, 0);
    return () => clearTimeout(timer);
  }, [bodies, read, readName]);

  return done.readName === readName ? done.results : NONE;
}

function entryOf<Result>(
  results: Results<Result>,
  body: StoredBody,
): [StoredBody, Result | null][] {
  const result = results.get(body);
  return result === undefined ? [] : [[body, result]];
}

/** 셈한 챕터. 읽을 수 없으면 `result` 가 `null` 이다. */
export interface ScannedChapter<Chapter, Result> {
  chapter: Chapter;
  result: Result | null;
  /** 셈한 본문. 열려 있는 챕터는 편집기의 글을 셈하므로 `null` 이다. */
  body: StoredBody | null;
}

/** 얼마나 셈했는지. */
export interface ScanProgress {
  /** 셈한 챕터의 수. */
  scanned: number;
  total: number;
  isDone: boolean;
  /** 읽을 수 없어 뺀 챕터의 수. */
  unreadable: number;
  hasFailed: boolean;
  retry: () => void;
}

export interface BookScan<Chapter, Result> extends ScanProgress {
  /** 셈한 챕터. 책의 순서대로다. */
  chapters: readonly ScannedChapter<Chapter, Result>[];
  /** 옮겨 온 챕터의 저장과 새로 읽기가 끝났다. 아니면 셈한 것에 옛 글이 섞여 있을 수 있다. */
  isFresh: boolean;
}

/** 편집기에 열려 있는 챕터. 저장하기 전의 글을 셈한 것이다. */
export interface OpenResult<Result> {
  chapterId: ChapterId;
  result: Result;
}

/** 글을 치는 동안 서버에 묻지 않고 기다리는 시간(ms). */
const SETTLED_AFTER = 500;
const NO_BODIES: readonly StoredBody[] = [];

interface BookScanOptions<Chapter, Result> {
  store: BookBodies;
  book: BookSession;
  /** 아직 받지 못했으면 `undefined` 다. */
  chapters: readonly Chapter[] | undefined;
  open: OpenResult<Result> | null;
  /** `null` 이면 책을 읽어만 둔다. */
  read: ReadBody<Result> | null;
  /** 이것이 같으면 셈하는 법도 같다. 이미 셈한 것을 다시 쓴다. */
  readName: string;
  /** 꺼져 있으면 책을 읽지도 셈하지도 않는다. */
  isOn: boolean;
}

export function useBookScan<Chapter extends { _id: ChapterId }, Result>({
  store,
  book,
  chapters,
  open,
  read,
  readName,
  isOn,
}: BookScanOptions<Chapter, Result>): BookScan<Chapter, Result> {
  const { bodies, isComplete, hasFailed } = useSyncExternalStore(store.subscribe, store.current);
  const openId = open?.chapterId;
  const closed = useMemo(
    () =>
      isOn && chapters !== undefined
        ? chapters.flatMap(({ _id }) => (_id === openId ? [] : (bodies.get(_id) ?? [])))
        : NO_BODIES,
    [isOn, chapters, openId, bodies],
  );
  const results = useResults(closed, read, readName);
  const isFresh = useFreshBodies({ store, book, chapters, openId, readName, isOn });

  const scanned = useMemo(
    () =>
      (chapters ?? []).flatMap<ScannedChapter<Chapter, Result>>((chapter) => {
        if (chapter._id === open?.chapterId) {
          return [{ chapter, result: open.result, body: null }];
        }
        const body = bodies.get(chapter._id);
        const result = body && results.get(body);
        return body === undefined || result === undefined ? [] : [{ chapter, result, body }];
      }),
    [chapters, open, bodies, results],
  );
  const total = chapters?.length ?? 0;
  return {
    chapters: scanned,
    scanned: scanned.length,
    unreadable: scanned.filter(({ result }) => result === null).length,
    ...{ total, hasFailed, isFresh },
    isDone: chapters !== undefined && isComplete && scanned.length === total,
    retry: () => void store.refresh(),
  };
}

/** 저장이 끝나기를 기다리는 상태. 나머지는 작가가 답하기 전에는 저장되지 않는다. */
const SAVING: ReadonlySet<SaveStatus["kind"]> = new Set(["saving", "offline", "retrying"]);

/**
 * 다른 곳에서 저장한 글까지 보게, 셈하는 법이 달라질 때마다 바뀐 챕터를 받는다. 바뀐 것이 없으면 빈 답 하나다. 다 받았는지를
 * 준다.
 */
function useFreshBodies<Chapter, Result>({
  store,
  book,
  chapters,
  openId,
  readName,
  isOn,
}: Omit<BookScanOptions<Chapter, Result>, "open" | "read"> & {
  openId: ChapterId | undefined;
}): boolean {
  const [settled, setSettled] = useState(readName);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(readName), SETTLED_AFTER);
    return () => clearTimeout(timer);
  }, [readName]);
  const left = [...book.statuses].filter(([chapterId]) => chapterId !== openId);
  /** 옮겨 온 챕터의 저장이 끝나면 그 글을 받는다. */
  const unsaved = left
    .filter(([, { kind }]) => kind !== "saved")
    .map(([chapterId]) => chapterId)
    .join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: 이 가운데 하나가 바뀌면 다시 받는다
  const wanted = useMemo(() => ({}), [store, isOn, settled, chapters, openId, unsaved]);
  const [received, setReceived] = useState<object | null>(null);
  useEffect(() => {
    if (!isOn) {
      return;
    }
    let isLatest = true;
    const receive = async () => {
      await store.refresh();
      if (isLatest) {
        setReceived(wanted);
      }
    };
    void receive();
    return () => {
      isLatest = false;
    };
  }, [store, isOn, wanted]);
  return received === wanted && !left.some(([, { kind }]) => SAVING.has(kind));
}
