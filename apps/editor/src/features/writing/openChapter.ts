/** 연 챕터 하나. 편집기, 본문과 제목의 저장, 서버의 버전 번호를 묶는다(docs/ARCHITECTURE.md §9.1). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, ChapterError } from "@epub/chapter";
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
  const editor = createManuscriptEditor(readBody(body), images);
  let baseVersion = body.version;
  /** 구독으로 안 서버의 버전. */
  let serverVersion = body.version;
  let seenDoc = editor.state.doc;
  let isPaused = false;
  let isReloading = false;
  let isClosed = false;
  /** `replaceBody` 를 부른 횟수. 그 전에 보낸 저장의 답은 버린다. */
  let replacements = 0;
  let titleDraft: string | null = null;

  const bodySaver: Autosaver = createAutosaver({
    send: async () => {
      const sentAt = replacements;
      const { stale, version } = await server.save({
        chapterId,
        doc: writeBody(editor),
        baseVersion,
      });
      if (stale) {
        return "stale";
      }
      if (replacements === sentAt) {
        baseVersion = version;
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

  const replaceBody = (doc: ChapterDoc, version: number) => {
    replacements += 1;
    baseVersion = version;
    replaceDoc(editor, doc);
    seenDoc = editor.state.doc;
    bodySaver.reset();
  };

  /** 서버가 앞섰으면 고친 것이 없을 때만 따라간다. 보내는 중이면 그 저장이 올린 번호일 수 있어 답을 기다린다. */
  const followServer = () => {
    if (isClosed || isPaused || bodySaver.isSending() || serverVersion <= baseVersion) {
      return;
    }
    if (!bodySaver.isUnsaved()) {
      void reload();
    } else if (bodySaver.status().kind !== "stale") {
      bodySaver.markStale();
    }
  };

  const reload = async () => {
    if (isReloading) {
      return;
    }
    isReloading = true;
    try {
      const latest = await server.getBody(chapterId);
      const doc = readBody(latest);
      await new Promise<void>((resolve) => afterComposition(editor, resolve));
      if (!(isClosed || isPaused || bodySaver.isUnsaved()) && latest.version > baseVersion) {
        replaceBody(doc, latest.version);
        onReloaded();
      } else if (!bodySaver.isUnsaved()) {
        return;
      }
    } catch (error) {
      if (error instanceof ChapterError) {
        bodySaver.reject({ kind: "rejected", code: error.code });
      }
      // 나머지는 다시 이어지거나 다음 저장이 번호를 올릴 때 또 불러온다.
      return;
    } finally {
      isReloading = false;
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
  type Look = ReturnType<typeof look>;
  const sessionOf = ({ status, baseVersion: version, title }: Look): ChapterSession => ({
    ...{ chapterId, editor, status, baseVersion: version, titleDraft: title },
    ...{ flush, replaceBody, pause, resume },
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
    isUnsaved: () => savers.some((saver) => saver.isUnsaved()),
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
