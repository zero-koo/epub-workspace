/** 책 전체에서 바꾸기와 그 되돌리기(docs/ARCHITECTURE.md §9.7). 챕터마다 따로 저장해 하나가 막혀도 나머지는 바뀐다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { SaveResult } from "@epub/backend/convex/chapters.js";
import {
  CHAPTER_SCHEMA_VERSION,
  type ChapterDoc,
  ChapterError,
  normalize,
  validateShape,
} from "@epub/chapter";
import type { Node } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import type { ConvexReactClient } from "convex/react";
import type { BookSession } from "../../contracts.js";
import { isOnline } from "../../lib/connection.js";
import { errorCode } from "../../lib/messages.js";
import { holdChapter, type UnsavedReason } from "../history/hold.js";
import type { StoredBody } from "../writing/body.js";
import type { BookBodies } from "../writing/bookBodies.js";
import { docOf } from "../writing/bookScan.js";
import type { Place } from "./places.js";
import { replacePlaces } from "./replace.js";

type ChapterId = Id<"chapters">;

/** 함께 저장하는 챕터의 수. */
const AT_ONCE = 4;

/** 챕터를 그대로 둔 까닭. */
export type SkipReason =
  /** 작가가 본 뒤에 글이 바뀌었다. */
  | "stale"
  /** 다른 곳에서 먼저 저장해 자동 저장이 멈춰 있다. */
  | "conflict"
  | "offline"
  /** 지금 글을 서버가 받지 않는다. */
  | "rejected"
  /** 원고 위의 물음에 아직 답하지 않았다. */
  | "locked"
  | "too-long"
  | "gone"
  | "signed-out"
  | "failed"
  | "stopped";

export interface RewriteTarget {
  convex: ConvexReactClient;
  /** 부를 때마다 가장 새 모습을 준다. */
  latestBook: () => BookSession;
  bodies: BookBodies;
}

/** 챕터 하나에서 바꿀 것. 작가가 본 그대로다. */
export interface Replacement {
  chapterId: ChapterId;
  places: readonly Place[];
  /** `places` 를 찾은 본문. 열려 있는 챕터는 `null` 이다. */
  body: StoredBody | null;
}

/** 바꾼 챕터. 되돌릴 때 쓴다. */
export interface Changed {
  chapterId: ChapterId;
  count: number;
  before: ChapterDoc;
  /** 바꾸고 난 버전. 그 뒤에 글이 또 바뀌었으면 되돌리지 않는다. */
  version: number;
}

export interface Skipped {
  chapterId: ChapterId;
  count: number;
  reason: SkipReason;
}

export interface RewriteResult<Done> {
  done: Done[];
  skipped: Skipped[];
}

export interface RewriteRun {
  /** 끝난 챕터의 수를 알린다. */
  onProgress: (finished: number) => void;
  isStopped: () => boolean;
}

/** 고른 자리를 챕터마다 바꾼다. 찾은 뒤에 글이 바뀐 챕터는 건드리지 않는다. */
export async function replaceInBook(
  target: RewriteTarget,
  replacements: readonly Replacement[],
  { replacement, ...run }: RewriteRun & { replacement: string },
): Promise<RewriteResult<Changed>> {
  return await eachChapter(target, replacements, {
    ...run,
    countOf: ({ places }) => places.length,
    versionOf: ({ body }) => body?.version,
    rewrite: async ({ chapterId, places, body }, opened) => {
      const before = opened?.doc ?? (body && docOf(body));
      const baseVersion = opened?.version ?? body?.version;
      // 열려 있던 챕터가 그 사이 닫혔거나, 닫혀 있던 챕터가 열려 글이 바뀌었다.
      if (!before || baseVersion === undefined || (body && body.version !== baseVersion)) {
        return "stale";
      }
      const tr = new Transform(before);
      replacePlaces(tr, places, replacement);
      const version = await save(target, { chapterId, baseVersion }, chapterDoc(tr.doc), {
        write: (edit) => target.convex.mutation(api.bookText.replace, edit),
        show: opened?.show,
      });
      return typeof version === "string"
        ? version
        : { chapterId, count: places.length, before: chapterDoc(before), version };
    },
  });
}

/** 바꾼 챕터를 바꾸기 전의 글로 되돌린다. 바꾼 뒤에 고친 챕터는 그대로 둔다. */
export async function undoInBook(
  target: RewriteTarget,
  changed: readonly Changed[],
  run: RewriteRun,
): Promise<RewriteResult<Changed>> {
  return await eachChapter(target, changed, {
    ...run,
    countOf: ({ count }) => count,
    versionOf: ({ version }) => version,
    rewrite: async (change, opened) => {
      const { chapterId, before, version: baseVersion } = change;
      if (opened !== null && opened.version !== baseVersion) {
        return "stale";
      }
      const version = await save(target, { chapterId, baseVersion }, before, {
        write: (edit) => target.convex.mutation(api.chapters.save, edit),
        show: opened?.show,
      });
      return typeof version === "string" ? version : change;
    },
  });
}

const chapterDoc = (doc: Node): ChapterDoc => normalize(validateShape(doc.toJSON()));

/** 편집기에 열린 챕터. 저장하지 못한 글을 모두 보낸 뒤의 모습이다. */
interface Opened {
  doc: Node;
  version: number;
  /** 원고를 새 글로 바꾼다. */
  show: (body: StoredBody) => void;
}

interface Rewriting<Job, Done> extends RewriteRun {
  countOf: (job: Job) => number;
  /** 이 버전이 아니면 할 수 없다. 편집기의 글에서 찾았으면 없다. */
  versionOf: (job: Job) => number | undefined;
  rewrite: (job: Job, opened: Opened | null) => Promise<Done | SkipReason>;
}

/** 열려 있는 챕터부터 한다. 작가가 기다리는 동안 원고를 멈춰 두는 시간이 가장 짧다. */
async function eachChapter<Job extends { chapterId: ChapterId }, Done extends object>(
  target: RewriteTarget,
  jobs: readonly Job[],
  { onProgress, isStopped, countOf, versionOf, rewrite }: Rewriting<Job, Done>,
): Promise<RewriteResult<Done>> {
  const openId = target.latestBook().current?.chapterId;
  const waiting = jobs.toSorted(
    (a, b) => Number(b.chapterId === openId) - Number(a.chapterId === openId),
  );
  const results = new Map<Job, Done | SkipReason>();

  const attempt = async (job: Job): Promise<Done | SkipReason> => {
    if (isStopped()) {
      return "stopped";
    }
    try {
      const wanted = { chapterId: job.chapterId, version: versionOf(job) };
      return await onChapter(target, wanted, async (opened) => await rewrite(job, opened));
    } catch (error) {
      return reasonOf(error);
    }
  };
  const work = async () => {
    for (let job = waiting.shift(); job !== undefined; job = waiting.shift()) {
      // biome-ignore lint/performance/noAwaitInLoops: 한 일꾼은 챕터를 하나씩 한다
      results.set(job, await attempt(job));
      onProgress(results.size);
    }
  };
  const first = waiting[0]?.chapterId === openId ? waiting.shift() : undefined;
  if (first !== undefined) {
    results.set(first, await attempt(first));
    onProgress(results.size);
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work));

  const done: Done[] = [];
  const skipped: Skipped[] = [];
  for (const job of jobs) {
    const result = results.get(job) ?? "stopped";
    if (typeof result === "string") {
      skipped.push({ chapterId: job.chapterId, count: countOf(job), reason: result });
    } else {
      done.push(result);
    }
  }
  return { done, skipped };
}

/** 저장하지 못한 글을 먼저 보내고, 열려 있는 원고는 끝날 때까지 멈춰 둔다. */
async function onChapter<Done>(
  { convex, latestBook }: RewriteTarget,
  { chapterId, version: wanted }: { chapterId: ChapterId; version: number | undefined },
  rewrite: (opened: Opened | null) => Promise<Done | SkipReason>,
): Promise<Done | SkipReason> {
  const { current, statuses, flushAll } = latestBook();
  const editor = current?.chapterId === chapterId ? current.editor : null;
  if (editor === null) {
    // 쓰다가 옮겨 온 챕터에 저장하지 못한 글이 남아 있을 수 있다.
    const isSaved = (statuses.get(chapterId)?.kind ?? "saved") === "saved";
    const reason = isSaved ? null : await unsavedReason(flushAll, chapterId);
    return reason ?? (isOnline(convex) ? await rewrite(null) : "offline");
  }
  if (!editor.isEditable) {
    return "locked";
  }
  if (wanted !== undefined && current?.baseVersion !== wanted) {
    // 할 수 없는 것이 분명하면 쓰고 있는 원고를 멈추지 않는다.
    return "stale";
  }
  const hold = holdChapter(latestBook, chapterId);
  try {
    const settled = await hold.settle();
    if (settled !== "saved") {
      return UNSAVED[settled];
    }
    const version = hold.version();
    return !isOnline(convex) || version === null
      ? "offline"
      : await rewrite({ doc: editor.state.doc, version, show: hold.show });
  } finally {
    hold.release();
  }
}

async function unsavedReason(
  flushAll: BookSession["flushAll"],
  chapterId: ChapterId,
): Promise<SkipReason | null> {
  const { unsaved } = await flushAll();
  const found = unsaved.find((chapter) => chapter.chapterId === chapterId);
  return found === undefined ? null : UNSAVED[found.reason];
}

const UNSAVED: Record<UnsavedReason, SkipReason> = {
  ...{ stale: "conflict", offline: "offline", rejected: "rejected" },
};

/** 새 글을 저장하고 화면이 그 글을 바탕으로 삼게 한다. 새 버전의 번호를 준다. */
async function save(
  { bodies }: RewriteTarget,
  base: { chapterId: ChapterId; baseVersion: number },
  next: ChapterDoc,
  {
    write,
    show,
  }: {
    write: (edit: typeof base & { doc: string }) => Promise<SaveResult>;
    show: Opened["show"] | undefined;
  },
): Promise<number | SkipReason> {
  const doc = JSON.stringify(next);
  const { stale, version } = await write({ ...base, doc });
  if (stale) {
    return "stale";
  }
  const body = { doc, docSchemaVersion: CHAPTER_SCHEMA_VERSION, version };
  show?.(body);
  bodies.set(base.chapterId, body);
  return version;
}

function reasonOf(error: unknown): SkipReason {
  switch (error instanceof ChapterError ? error.code : errorCode(error)) {
    case "text-too-long":
    case "body-too-large":
      return "too-long";
    case "not-found":
      return "gone";
    case "unauthenticated":
      return "signed-out";
    default:
      return "failed";
  }
}
