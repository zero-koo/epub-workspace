/**
 * 여러 기능이 함께 쓰는 모양. 타입만 둔다. 바꾸면 나란히 도는 티켓이 모두 영향을 받으므로 코디네이터와 먼저 정한다.
 */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { PublicErrorCode } from "@epub/backend/convex/lib/publicErrors.js";
import type { ChapterDoc } from "@epub/chapter";
import type { Editor } from "@tiptap/core";

/** docs/SCREENS.md §9.4 의 여섯 상태. */
export type SaveStatus =
  /** `savedAt` 은 이 화면에서 서버가 받은 시각(ms)이다. 연 뒤로 저장한 적이 없으면 `null` 이다. */
  | { kind: "saved"; savedAt: number | null }
  /** 바꾼 것이 있거나 보내는 중이다. */
  | { kind: "saving" }
  | { kind: "offline" }
  /** 실패해서 다시 하는 중이다. */
  | { kind: "retrying" }
  /** 다른 곳에서 먼저 저장해 멈췄다. */
  | { kind: "stale" }
  /** 서버가 본문을 거절했다. 코드마다 문구가 있다(docs/SCREENS.md §16.1). */
  | { kind: "rejected"; code: Exclude<PublicErrorCode, "image-not-found"> }
  /** 지워진 이미지가 본문에 있어 거절했다. `ids` 는 빼면 저장되는 이미지다. */
  | { kind: "rejected"; code: "image-not-found"; ids: readonly string[] };

export type FlushResult = "saved" | "stale" | "rejected" | "offline";

/** 열려 있는 챕터 하나. */
export interface ChapterSession {
  readonly chapterId: Id<"chapters">;
  readonly editor: Editor;
  readonly status: SaveStatus;
  /** 지금 글이 바탕으로 삼은 서버의 버전 번호. */
  readonly baseVersion: number;
  /** 서버가 아직 받지 않은 챕터 제목. 고친 것이 없으면 `null` 이다. */
  readonly titleDraft: string | null;
  /** 서버가 아직 받지 않은 글이나 제목이 지금 있는지. 챕터를 닫은 뒤에도 답한다. */
  isUnsaved: () => boolean;
  /** 기다리지 않고 바로 저장하고, 끝난 결과를 준다. */
  flush: () => Promise<FlushResult>;
  /** 챕터의 본문을 서버에서 온 글로 바꾼다. 저장할 것으로 세지 않는다. */
  replaceBody: (doc: ChapterDoc, version: number) => void;
  /** 자동 저장과 고치기를 멈춘다. */
  pause: () => void;
  resume: () => void;
}

export interface UnsavedChapter {
  chapterId: Id<"chapters">;
  reason: Exclude<FlushResult, "saved">;
}

/** 열려 있는 책 하나. */
export interface BookSession {
  readonly projectId: Id<"projects">;
  /** 챕터가 없거나 본문을 아직 받지 못했으면 `null` 이다. */
  readonly current: ChapterSession | null;
  /** 이 화면에서 연 챕터들의 저장 상태. */
  readonly statuses: ReadonlyMap<Id<"chapters">, SaveStatus>;
  flushAll: () => Promise<{ unsaved: UnsavedChapter[] }>;
  openHistory: (chapterId: Id<"chapters">) => void;
  openBookInfo: () => void;
  openExport: () => void;
  /** 이 기기에 글을 남길 수 있는지 상태 줄에 알린다. */
  setLocalBackup: (state: "on" | "off") => void;
}

/** 서재가 고른 파일로 가져오기를 시작한다. */
export type StartImport = (files: File[]) => void;

/** 여닫는 창과 서랍이 받는 값. */
export interface PanelProps {
  open: boolean;
  onClose: () => void;
}
