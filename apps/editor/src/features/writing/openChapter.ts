/** 연 챕터 하나. 편집기, 본문과 제목의 저장, 서버의 버전 번호를 묶는다(docs/ARCHITECTURE.md §9.1). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, ChapterError, normalize } from "@epub/chapter";
import type { ChapterSession, FlushResult, SaveStatus } from "../../contracts.js";
import { type Autosaver, createAutosaver, type Rejection } from "./autosaver.js";
import { readBody, type StoredBody, writeBody } from "./body.js";
import type { ImageUrls } from "./imageUrls.js";
import { afterComposition, createManuscriptEditor, replaceDoc } from "./manuscriptEditor.js";
import type { WritingServer } from "./server.js";

export interface OpenChapter {
  /** 지금의 모습. 저장 상태, 버전, 제목, 거절된 까닭이 바뀌면 새 객체다. */
  session: () => ChapterSession;
  /** 본문이 거절된 까닭. */
  bodyRejection: () => Rejection | null;
  title: TitleDraft;
  isUnsaved: () => boolean;
  /** 멈춰 두어 고칠 수 없다. */
  isPaused: () => boolean;
  /** 고친 것을 기다리지 않고 보낸다. 멈춰 둔 챕터는 건너뛴다. */
  hurry: () => void;
  wake: () => void;
  close: () => void;
}

/** 제목 고치기. 서버가 아직 받지 않은 제목은 `ChapterSession.titleDraft` 다. */
export interface TitleDraft {
  rejection: () => Rejection | null;
  change: (text: string) => void;
  hurry: () => void;
}

export interface OpenChapterOptions {
  chapterId: Id<"chapters">;
  body: StoredBody;
  server: WritingServer;
  images: ImageUrls;
  onChange: () => void;
  /** 고친 것이 없는 원고를 다른 곳에서 저장한 글로 바꿨다. */
  onReloaded: () => void;
}

/** 뒤의 것일수록 먼저 알린다. */
const SEVERITY: Record<SaveStatus["kind"], number> = {
  saved: 0,
  saving: 1,
  retrying: 2,
  offline: 3,
  rejected: 4,
  stale: 5,
};

export function openChapter({
  chapterId,
  body,
  server,
  images,
  onChange,
  onReloaded,
}: OpenChapterOptions): OpenChapter {
  const opened = readBody(body);
  const editor = createManuscriptEditor(opened, images);
  let baseVersion = body.version;
  /** 구독으로 안 서버의 버전. */
  let serverVersion = body.version;
  /** `baseVersion` 의 글. */
  let baseDoc = canonical(opened);
  let seenDoc = editor.state.doc;
  let isPaused = false;
  let isCatchingUp = false;
  let isClosed = false;
  /** `replaceBody` 를 부른 횟수. 그 전에 보낸 저장의 답은 버린다. */
  let replacements = 0;
  let titleDraft: string | null = null;

  const bodySaver: Autosaver = createAutosaver({
    send: async () => {
      const sentAt = replacements;
      const doc = writeBody(editor);
      let saved = await server.save({ chapterId, doc, baseVersion });
      if (saved.stale) {
        const latest = await server.getBody(chapterId);
        if (replacements !== sentAt || !isBaseDoc(latest)) {
          return "stale";
        }
        saved = await server.save({ chapterId, doc, baseVersion: latest.version });
        if (saved.stale) {
          return "stale";
        }
      }
      if (replacements === sentAt) {
        baseVersion = saved.version;
        baseDoc = doc;
      }
      return "saved";
    },
    isOnline: server.isOnline,
    onChange: () => {
      followServer();
      publish();
    },
  });

  const titleSaver: Autosaver = createAutosaver({
    send: async () => {
      if (titleDraft !== null) {
        await server.rename(chapterId, titleDraft);
      }
      return "saved";
    },
    isOnline: server.isOnline,
    onChange: () => {
      if (!titleSaver.isUnsaved()) {
        titleDraft = null;
      }
      publish();
    },
  });

  /**
   * 서버가 앞섰어도 글은 이 화면이 바탕으로 삼은 그대로인지. 수동 저장을 남기면 글은 그대로이고 번호만 오른다. 그때는 덮을
   * 남의 글이 없다.
   */
  const isBaseDoc = (latest: StoredBody): boolean => {
    try {
      return canonical(readBody(latest)) === baseDoc;
    } catch (error) {
      if (error instanceof ChapterError) {
        return false;
      }
      throw error;
    }
  };

  const replaceBody = (doc: ChapterDoc, version: number) => {
    // 책 전체에서 바꾸는 동안 챕터를 옮기면 닫힌 뒤에 답이 온다.
    if (isClosed) {
      return;
    }
    replacements += 1;
    baseVersion = version;
    replaceDoc(editor, doc);
    baseDoc = canonical(doc);
    seenDoc = editor.state.doc;
    bodySaver.reset();
  };

  /** 보내는 중이면 그 저장이 올린 번호일 수 있어 답을 기다린다. */
  const canFollow = () => !(isClosed || isPaused || bodySaver.isSending());
  /** 서버가 앞섰으면 따라간다. */
  const followServer = () => {
    if (canFollow() && serverVersion > baseVersion && bodySaver.status().kind !== "stale") {
      void catchUp();
    }
  };

  const catchUp = async () => {
    if (isCatchingUp) {
      return;
    }
    isCatchingUp = true;
    try {
      const latest = await server.getBody(chapterId);
      await new Promise<void>((resolve) => afterComposition(editor, resolve));
      if (!canFollow() || latest.version <= baseVersion) {
        return;
      }
      if (isBaseDoc(latest)) {
        baseVersion = latest.version;
        publish();
      } else if (bodySaver.isUnsaved()) {
        bodySaver.markStale();
      } else {
        replaceBody(readBody(latest), latest.version);
        onReloaded();
      }
    } catch (error) {
      if (error instanceof ChapterError) {
        bodySaver.reject({ kind: "rejected", code: error.code });
      }
      // 나머지는 다음 저장이 번호를 올리거나 어긋날 때 또 묻는다.
      return;
    } finally {
      isCatchingUp = false;
    }
    followServer();
  };

  editor.on("update", () => {
    if (editor.state.doc !== seenDoc) {
      seenDoc = editor.state.doc;
      bodySaver.changed();
    }
  });
  const stopWatching = server.watchVersion(chapterId, (version) => {
    serverVersion = Math.max(serverVersion, version);
    followServer();
  });

  const savers = [bodySaver, titleSaver];

  const flush = async (): Promise<FlushResult> => {
    const [bodyResult, titleResult] = await Promise.all([bodySaver.flush(), titleSaver.flush()]);
    return SEVERITY[titleResult] > SEVERITY[bodyResult] ? titleResult : bodyResult;
  };
  const setPaused = (paused: boolean) => {
    if (isClosed) {
      return;
    }
    isPaused = paused;
    editor.setEditable(!paused, false);
    for (const saver of savers) {
      if (paused) {
        saver.pause();
      } else {
        saver.resume();
      }
    }
    followServer();
    publish();
  };
  const pause = () => setPaused(true);
  const resume = () => setPaused(false);

  const look = () => ({
    status: savers
      .map((saver) => saver.status())
      .reduce((worst, next) => (isWorse(next, worst) ? next : worst)),
    baseVersion,
    title: titleDraft,
    isPaused,
    bodyRejection: bodySaver.rejection(),
    titleRejection: titleSaver.rejection(),
  });
  const isUnsaved = () => savers.some((saver) => saver.isUnsaved());
  type Look = ReturnType<typeof look>;
  const sessionOf = ({ status, baseVersion: version, title }: Look): ChapterSession => ({
    ...{ chapterId, editor, status, baseVersion: version, titleDraft: title },
    ...{ isUnsaved, flush, replaceBody, pause, resume },
  });
  let shown = look();
  let session = sessionOf(shown);
  /** 글자를 칠 때마다 불리므로 보이는 것이 바뀐 때만 알린다. */
  const publish = () => {
    const next = look();
    if (!isSameLook(shown, next)) {
      shown = next;
      session = sessionOf(next);
      onChange();
    }
  };

  return {
    session: () => session,
    bodyRejection: bodySaver.rejection,
    title: {
      rejection: titleSaver.rejection,
      change: (text) => {
        titleDraft = text;
        titleSaver.changed();
      },
      hurry: titleSaver.hurry,
    },
    isPaused: () => isPaused,
    isUnsaved,
    hurry: () => {
      for (const saver of savers) {
        saver.hurry();
      }
    },
    wake: () => {
      for (const saver of savers) {
        saver.wake();
      }
    },
    close: () => {
      isClosed = true;
      stopWatching();
      for (const saver of savers) {
        saver.dispose();
      }
      editor.destroy();
    },
  };
}

/** `writeBody` 가 쓰는 꼴. 글이 같으면 글자도 같다. */
const canonical = (doc: ChapterDoc): string => JSON.stringify(normalize(doc));

function isWorse(next: SaveStatus, than: SaveStatus): boolean {
  if (next.kind === "saved" && than.kind === "saved") {
    return (next.savedAt ?? 0) > (than.savedAt ?? 0);
  }
  return SEVERITY[next.kind] > SEVERITY[than.kind];
}

const isSameLook = <Look extends { status: SaveStatus }>(a: Look, b: Look): boolean =>
  isSameStatus(a.status, b.status) &&
  (Object.keys(a) as (keyof Look)[]).every((key) => key === "status" || a[key] === b[key]);

const isSameStatus = (a: SaveStatus, b: SaveStatus): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
