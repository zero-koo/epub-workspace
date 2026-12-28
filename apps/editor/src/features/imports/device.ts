/**
 * 이 기기에만 남는 것. 파일 이름과 닫은 줄이다(docs/SCREENS.md §7). 서버는 파일 이름을 받지 않는다.
 */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useSyncExternalStore } from "react";

type ImportId = Id<"imports">;

export interface Note {
  fileName?: string;
  isClosed?: boolean;
  /** 마지막으로 적은 시각(ms). */
  at: number;
}
export type Notes = ReadonlyMap<string, Note>;

const KEY = "imports";
/** 끝난 지 하루가 지난 줄은 어차피 숨는다. 그보다 넉넉히 둔다. */
const KEPT_MS = 2 * 24 * 60 * 60 * 1000;

const listeners = new Set<() => void>();
/** `notes` 는 `text` 를 읽은 것이다. 저장소에 쓰지 못하면 `text` 는 그대로 두고 이 탭에서만 `notes` 를 바꾼다. */
let text: string | null = null;
let notes: Notes = new Map();

function read(): Notes {
  let stored: string | null;
  try {
    stored = localStorage.getItem(KEY);
  } catch {
    return notes;
  }
  if (stored !== text) {
    text = stored;
    notes = parse(stored);
  }
  return notes;
}

function parse(stored: string | null): Notes {
  try {
    const value: unknown = JSON.parse(stored ?? "{}");
    return new Map(
      Object.entries(value ?? {}).filter((entry): entry is [string, Note] => isNote(entry[1])),
    );
  } catch {
    return new Map();
  }
}

const isNote = (value: unknown): value is Note =>
  typeof value === "object" &&
  value !== null &&
  "at" in value &&
  typeof value.at === "number" &&
  (!("fileName" in value) || typeof value.fileName === "string");

function write(importId: ImportId, change: Omit<Note, "at">): void {
  const at = Date.now();
  const before = read();
  const next = new Map([...before].filter(([, note]) => at - note.at < KEPT_MS));
  next.set(importId, { ...before.get(importId), ...change, at });
  notes = next;
  try {
    const written = JSON.stringify(Object.fromEntries(next));
    localStorage.setItem(KEY, written);
    text = written;
  } catch {
    // 이 탭에서만 남는다.
  }
  notifyAll();
}

function notifyAll(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 다른 탭에서 닫은 줄은 이 탭에서도 사라진다.
  globalThis.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener("storage", listener);
  };
}

export const rememberFileName = (importId: ImportId, fileName: string): void =>
  write(importId, { fileName });

export const closeImport = (importId: ImportId): void => write(importId, { isClosed: true });

/** 로그아웃했다. */
export function forgetNotes(): void {
  text = null;
  notes = new Map();
  try {
    localStorage.removeItem(KEY);
  } catch {
    // 적어 둔 것이 없다.
  }
  notifyAll();
}

export const useNotes = (): Notes => useSyncExternalStore(subscribe, read);
